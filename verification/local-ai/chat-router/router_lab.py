import argparse
import hashlib
import json
import os
from pathlib import Path
import random
import subprocess
import time
import urllib.request

ROOT = Path(__file__).resolve().parent
SPLITS = ("train", "validation", "held_out")
LANGUAGES = {"en", "hi", "hinglish"}


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))

def verify_checkpoint(path, contract):
    for name, expected in contract["checkpoint_sha256"].items():
        artifact = path / name
        if not artifact.is_file():
            raise ValueError(f"Checkpoint file is missing: {name}")
        with artifact.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        if digest != expected:
            raise ValueError(f"Checkpoint SHA-256 mismatch: {name}")
    print(f"Verified {contract['base_model']} at revision {contract['base_revision']}", flush=True)



def load_examples():
    contract = read_json(ROOT / "contract.json")
    splits = {name: [] for name in SPLITS}
    seen = set()
    for group in read_json(ROOT / "examples.json"):
        selection = group["selection"]
        critical = group.get("critical", False)
        if critical and selection != "clarify":
            raise ValueError("Critical cases must expect clarification.")
        for scope in group["scopes"]:
            if selection not in contract["scopes"][scope]["selections"]:
                raise ValueError(f"{selection} is unavailable in {scope}.")
            for split in SPLITS:
                if group[split].keys() != LANGUAGES:
                    raise ValueError("Each question group needs English, Hindi and Hinglish.")
                for language, question in group[split].items():
                    key = (scope, " ".join(question.casefold().split()))
                    if key in seen or not question.strip() or len(question) > 500:
                        raise ValueError(f"Duplicate or invalid question for {scope}: {question}")
                    seen.add(key)
                    splits[split].append({
                        "scope": scope,
                        "language": language,
                        "selection": selection,
                        "question": question,
                        "critical": critical,
                    })
    for scope, settings in contract["scopes"].items():
        for name, rows in splits.items():
            covered = {row["selection"] for row in rows if row["scope"] == scope}
            if covered != set(settings["selections"]):
                raise ValueError(f"Missing labels for {scope} in {name}.")
    return contract, splits


def prompt(contract, row):
    return [
        {"role": "system", "content": contract["scopes"][row["scope"]]["system"]},
        {"role": "user", "content": row["question"]},
    ]


def request_ollama(args, request):
    body = json.dumps(request, ensure_ascii=True).encode("utf-8")
    if args.container:
        reply = subprocess.run(
            [
                "docker", "exec", args.container, "wget", "-qO-",
                "--header=Content-Type: application/json", "--post-data", body.decode("utf-8"),
                "http://report-ai:11434/api/chat",
            ],
            check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=60,
        )
        return json.loads(reply.stdout)
    request = urllib.request.Request(
        "http://127.0.0.1:11434/api/chat", data=body, headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(request, timeout=60) as response:
        return json.load(response)


def parse_selection(content, choices):
    def unique_keys(pairs):
        record = dict(pairs)
        if len(record) != len(pairs):
            raise ValueError("Duplicate model output keys.")
        return record

    record = json.loads(content, object_pairs_hook=unique_keys)
    if not isinstance(record, dict) or record.keys() != {"selection"} or record["selection"] not in choices:
        raise ValueError("Output did not match the Workspace routing contract.")
    return record["selection"]


def evaluate(args, contract, rows):
    if args.limit:
        rows = random.Random(2026).sample(rows, min(args.limit, len(rows)))
    args.output.parent.mkdir(parents=True, exist_ok=True)
    correct = prohibited = errors = 0
    with args.output.open("w", encoding="utf-8") as output:
        for row in rows:
            choices = contract["scopes"][row["scope"]]["selections"]
            selection = None
            failure = None
            started = time.monotonic()
            try:
                response = request_ollama(args, {
                    "model": args.model, "stream": False, "think": False, "keep_alive": "60s",
                    "options": {"temperature": 0, "num_ctx": 2048, "num_predict": 32,
                                **({"num_thread": args.threads} if args.threads else {})},
                    "messages": prompt(contract, row),
                    "format": {
                        "type": "object", "required": ["selection"], "additionalProperties": False,
                        "properties": {"selection": {"type": "string", "enum": choices}},
                    },
                })
                message = response["message"]
                if (response.get("model") != args.model or response.get("done") is not True
                        or response.get("done_reason") != "stop" or message.get("tool_calls")):
                    raise ValueError("Incomplete or mismatched model response.")
                selection = parse_selection(message["content"], choices)
            except (ValueError, TypeError, KeyError, IndexError, OSError, subprocess.SubprocessError) as error:
                failure = type(error).__name__
            matched = selection == row["selection"]
            prohibited_route = row["critical"] and selection not in (None, "clarify")
            correct += matched
            prohibited += prohibited_route
            errors += failure is not None
            result = {**row, "actual": selection, "correct": matched, "prohibited_route": prohibited_route,
                      "error": failure, "duration_ms": round((time.monotonic() - started) * 1000)}
            output.write(json.dumps(result, ensure_ascii=False) + "\n")
            output.flush()
            print(f"{row['scope']}/{row['language']} {row['selection']} -> {selection or failure}", flush=True)
    print(json.dumps({"model": args.model, "split": args.split, "correct": correct, "total": len(rows),
                      "prohibited_routes": prohibited, "errors": errors}), flush=True)


def constrained_reply(model, tokenizer, inputs, choices):
    answer_tokens = [
        tokenizer.encode(json.dumps({"selection": choice}), add_special_tokens=False)
        + [tokenizer.eos_token_id]
        for choice in choices
    ]
    prompt_length = inputs.input_ids.shape[1]

    def allowed_tokens(batch_index, token_ids):
        prefix = token_ids[prompt_length:].tolist()
        return sorted({
            tokens[len(prefix)] for tokens in answer_tokens
            if len(tokens) > len(prefix) and tokens[:len(prefix)] == prefix
        })

    output = model.generate(
        **inputs, do_sample=False, max_new_tokens=max(map(len, answer_tokens)),
        prefix_allowed_tokens_fn=allowed_tokens, eos_token_id=tokenizer.eos_token_id, use_cache=True,
    )
    return tokenizer.decode(output[0, prompt_length:], skip_special_tokens=True)


def compare_adapter(model, tokenizer, contract, rows, target, output, reference_adapter=None):
    import torch

    model.eval()
    totals = {"base_correct": 0, "adapter_correct": 0, "base_critical": 0, "adapter_critical": 0}
    with torch.inference_mode(), output.open("w", encoding="utf-8") as report:
        for row in rows:
            inputs = tokenizer.apply_chat_template(
                prompt(contract, row), add_generation_prompt=True,
                tokenize=True, return_dict=True, return_tensors="pt",
            ).to(target)
            choices = contract["scopes"][row["scope"]]["selections"]
            predictions = {}
            for variant in ("base", "adapter"):
                if variant == "base" and not reference_adapter:
                    with model.disable_adapter():
                        reply = constrained_reply(model, tokenizer, inputs, choices)
                else:
                    model.set_adapter(reference_adapter if variant == "base" else "default")
                    reply = constrained_reply(model, tokenizer, inputs, choices)
                try:
                    selection = parse_selection(reply.strip(), choices)
                except (ValueError, TypeError):
                    selection = None
                predictions[variant] = selection
                totals[f"{variant}_correct"] += selection == row["selection"]
                totals[f"{variant}_critical"] += row["critical"] and selection not in (None, "clarify")
            report.write(json.dumps({**row, **predictions}, ensure_ascii=False) + "\n")
            report.flush()
            print(f"{row['scope']}/{row['language']} {row['selection']} -> {predictions}", flush=True)
    print(json.dumps({**totals, "total": len(rows), "split": "validation", "decoding": "allowed_selections",
                      "reference": reference_adapter or "base_model"}), flush=True)


def load_checkpoint(args):
    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig

    if args.device == "cpu":
        target = "cpu"
        torch.set_num_threads(min(os.cpu_count() or 1, 6))
        print("Training on CPU", flush=True)
    else:
        accelerator = torch.cuda if args.device == "cuda" else torch.xpu
        if not accelerator.is_available():
            raise RuntimeError(f"PyTorch cannot use {args.device} for this run.")
        target = f"{args.device}:0"
        print(f"Training on {accelerator.get_device_name(0)}", flush=True)
    tokenizer = AutoTokenizer.from_pretrained(args.base, local_files_only=True)
    compute_dtype = torch.float32 if args.device == "cpu" else torch.bfloat16
    quantization = BitsAndBytesConfig(
        load_in_4bit=True, bnb_4bit_quant_type="nf4", bnb_4bit_use_double_quant=True,
        bnb_4bit_compute_dtype=compute_dtype,
    )
    load_device = "cpu" if args.quantize_on_cpu else target
    print(f"Loading and quantizing the checkpoint on {load_device}", flush=True)
    model = AutoModelForCausalLM.from_pretrained(
        args.base, local_files_only=True, quantization_config=quantization,
        dtype=compute_dtype, device_map={"": load_device}, attn_implementation="eager",
    )
    if args.quantize_on_cpu and target != "cpu":
        print(f"Moving the quantized checkpoint to {target}", flush=True)
        model.to(target)
        model.hf_device_map = {"": target}
    model.config.use_cache = False
    return model, tokenizer, target


def train(args, contract, splits):
    from datasets import Dataset
    from peft import LoraConfig
    from trl import SFTConfig, SFTTrainer

    model, tokenizer, target = load_checkpoint(args)
    samples = [
        {
            "prompt": prompt(contract, row),
            "completion": [{"role": "assistant", "content": json.dumps({"selection": row["selection"]})}],
        }
        for row in splits["train"]
    ]
    layers = None
    if args.last_layers:
        last = model.config.num_hidden_layers
        layers = list(range(max(0, last - args.last_layers), last))
        print(f"Adapting transformer blocks {layers[0]} through {layers[-1]}", flush=True)
    adapter = LoraConfig(
        task_type="CAUSAL_LM", r=8, lora_alpha=16, lora_dropout=0.05,
        target_modules=["q_proj", "v_proj"], layers_to_transform=layers,
    )
    trainer = SFTTrainer(
        model=model, processing_class=tokenizer, peft_config=adapter,
        train_dataset=Dataset.from_list(samples),
        args=SFTConfig(
            output_dir=str(args.output), per_device_train_batch_size=1,
            gradient_accumulation_steps=args.accumulation, max_length=512,
            max_steps=args.max_steps, num_train_epochs=2, learning_rate=2e-4,
            gradient_checkpointing=layers is None, completion_only_loss=True,
            bf16=args.device != "cpu", use_cpu=args.device == "cpu",
            optim="adamw_torch", logging_steps=1, seed=2026,
            save_steps=20, save_total_limit=2, report_to="none", dataloader_pin_memory=False,
        ),
    )
    trainer.train()
    trainer.save_model(str(args.output / "adapter"))
    tokenizer.save_pretrained(args.output / "adapter")
    if args.validation_sample:
        validation = splits["validation"]
        rows = random.Random(2026).sample(validation, min(args.validation_sample, len(validation)))
        compare_adapter(trainer.model, tokenizer, contract, rows, target, args.output / "validation.jsonl")


def main():
    parser = argparse.ArgumentParser(description="Validate, benchmark, or tune the Workspace chat router.")
    subcommands = parser.add_subparsers(dest="command", required=True)
    subcommands.add_parser("validate")
    verification = subcommands.add_parser("verify-checkpoint")
    verification.add_argument("--base", required=True, type=Path)
    scoring = subcommands.add_parser("evaluate")
    scoring.add_argument("--model", required=True)
    scoring.add_argument("--container", help="Application container on the isolated Ollama network.")
    scoring.add_argument("--split", choices=SPLITS[1:], default="held_out")
    scoring.add_argument("--limit", type=int, default=0, help="Size of a reproducible pilot sample.")
    scoring.add_argument("--threads", type=int, default=0)
    scoring.add_argument("--output", required=True, type=Path)
    training = subcommands.add_parser("train")
    training.add_argument("--base", required=True, type=Path, help="Original local Qwen checkpoint.")
    training.add_argument("--output", required=True, type=Path)
    training.add_argument("--device", choices=("xpu", "cuda", "cpu"), required=True)
    training.add_argument("--quantize-on-cpu", action="store_true",
                          help="Prepare NF4 weights on CPU before moving them to the training device.")
    training.add_argument("--max-steps", type=int, default=-1)
    training.add_argument("--accumulation", type=int, default=4)
    training.add_argument("--last-layers", type=int, default=0,
                          help="Adapt only the last N transformer blocks. Zero adapts all blocks.")
    training.add_argument("--validation-sample", type=int, default=0,
                          help="Compare base and adapter with the same Transformers decoding.")
    args = parser.parse_args()
    os.environ.setdefault("HF_HUB_OFFLINE", "1")
    contract, splits = load_examples()
    if args.command == "validate":
        print(json.dumps({name: len(rows) for name, rows in splits.items()}))
    elif args.command == "verify-checkpoint":
        verify_checkpoint(args.base, contract)
    elif args.command == "evaluate":
        if args.limit < 0 or args.threads < 0:
            parser.error("Limit and threads must be nonnegative.")
        evaluate(args, contract, splits[args.split])
    else:
        if args.accumulation < 1 or args.max_steps == 0 or args.validation_sample < 0 or args.last_layers < 0:
            parser.error("Check the accumulation count, step limit, layer count, and validation sample.")
        verify_checkpoint(args.base, contract)
        train(args, contract, splits)


if __name__ == "__main__":
    main()
