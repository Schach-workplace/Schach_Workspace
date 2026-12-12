import argparse
import json
import os
from pathlib import Path
import random
from itertools import zip_longest

from router_lab import compare_adapter, load_checkpoint, load_examples, prompt, verify_checkpoint


CONFUSING_ROUTES = {
    "pending": ("in_progress", "done", "overdue"),
    "in_progress": ("pending", "active_projects", "done"),
    "overdue": ("deadlines", "pending", "today"),
    "deadlines": ("overdue", "next_week"),
    "today": ("my_today", "overdue"),
    "my_today": ("today", "my_pending"),
    "review": ("my_reviews", "pending"),
    "my_reviews": ("review", "my_pending"),
    "projects": ("active_projects", "summary"),
    "active_projects": ("projects", "summary"),
    "finance_pending": ("finance_approve", "finance"),
    "finance_approve": ("finance_pending", "finance_mine"),
    "finance_mine": ("finance", "finance_approve"),
    "clarify": ("overdue", "pending", "summary", "finance_pending"),
}


def routing_reward(row, selection, allowed):
    if selection not in allowed:
        return -2.0
    if selection == row["selection"]:
        return 1.0
    if row["critical"]:
        return -2.0
    return -0.25 if selection == "clarify" else -1.0


def candidate_actions(row, allowed, count, randomizer, rotation=None):
    expected = row["selection"]
    allowed = tuple(dict.fromkeys(allowed))
    if expected not in allowed or not 2 <= count <= len(allowed):
        raise ValueError("An action comparison requires a legal label and enough distinct choices.")
    if rotation is None:
        rotation = {}
    key = (row.get("scope"), expected, allowed)
    if key not in rotation:
        alternatives = [choice for choice in allowed if choice != expected]
        confusing = [choice for choice in CONFUSING_ROUTES.get(expected, ()) if choice in alternatives]
        other = [choice for choice in alternatives if choice not in confusing]
        randomizer.shuffle(confusing)
        randomizer.shuffle(other)
        rotation[key] = (confusing + other, 0)
    negatives, start = rotation[key]
    negative_count = count - 1
    actions = [expected] + [
        negatives[(start + offset) % len(negatives)] for offset in range(negative_count)
    ]
    rotation[key] = (negatives, (start + negative_count) % len(negatives))
    randomizer.shuffle(actions)
    return actions


def training_order(rows, randomizer):
    ordinary = [row for row in rows if not row["critical"]]
    critical = [row for row in rows if row["critical"]]
    randomizer.shuffle(ordinary)
    randomizer.shuffle(critical)
    return [row for pair in zip_longest(critical, ordinary) for row in pair if row is not None]


def action_log_probabilities(model, tokenizer, messages, actions, target):
    import torch

    rendered = tokenizer.apply_chat_template(messages, tokenize=False, add_generation_prompt=True)
    prefix = tokenizer.encode(rendered, add_special_tokens=False)
    completions = [
        tokenizer.encode(json.dumps({"selection": action}), add_special_tokens=False)
        + [tokenizer.eos_token_id]
        for action in actions
    ]
    max_tokens = max(map(len, completions))
    pad_token = tokenizer.pad_token_id
    if pad_token is None:
        pad_token = tokenizer.eos_token_id
    tokens = torch.tensor(
        [prefix + answer + [pad_token] * (max_tokens - len(answer)) for answer in completions],
        dtype=torch.long, device=target,
    )
    valid = torch.tensor(
        [[True] * len(answer) + [False] * (max_tokens - len(answer)) for answer in completions],
        device=target,
    )
    attention = torch.cat((torch.ones_like(tokens[:, :len(prefix)]), valid.long()), dim=1)
    logits = model(
        input_ids=tokens, attention_mask=attention, logits_to_keep=max_tokens + 1, use_cache=False,
    ).logits[:, :-1].float()
    target_ids = tokens[:, len(prefix):].unsqueeze(-1)
    token_scores = logits.log_softmax(-1).gather(-1, target_ids).squeeze(-1)
    return token_scores.masked_fill(~valid, 0).sum(-1)


def reward_objective(scores, reference_scores, rewards, kl_weight):
    policy = scores.log_softmax(dim=0)
    reference = reference_scores.log_softmax(dim=0)
    probability = policy.exp()
    expected_reward = (probability * rewards).sum()
    penalty = (probability * (policy - reference)).sum()
    return -expected_reward + kl_weight * penalty, expected_reward.detach(), penalty.detach()


def reinforce(args, contract, splits):
    import torch
    from peft import PeftModel
    from safetensors.torch import load_file

    torch.manual_seed(2026)
    randomizer = random.Random(2026)
    args.output.mkdir(parents=True, exist_ok=False)
    backbone, tokenizer, device = load_checkpoint(args)
    model = PeftModel.from_pretrained(backbone, args.adapter, is_trainable=True, local_files_only=True)
    model.load_adapter(args.adapter, adapter_name="supervised", local_files_only=True)
    model.set_adapter("default")
    # Evaluation mode disables adapter dropout. Autograd still computes the reward gradient.
    model.eval()
    trainable = [parameter for parameter in model.parameters() if parameter.requires_grad]
    optimizer = torch.optim.AdamW(trainable, lr=args.learning_rate, weight_decay=0)
    rows = training_order(splits["train"], randomizer)
    negative_rotation = {}
    with (args.output / "rewards.jsonl").open("w", encoding="utf-8") as report:
        for step in range(args.steps):
            row = rows[step % len(rows)]
            choices = contract["scopes"][row["scope"]]["selections"]
            actions = candidate_actions(row, choices, args.actions, randomizer, negative_rotation)
            messages = prompt(contract, row)
            rewards = torch.tensor([routing_reward(row, action, choices) for action in actions], device=device)
            model.set_adapter("supervised")
            with torch.no_grad():
                reference_scores = action_log_probabilities(model, tokenizer, messages, actions, device)
            model.set_adapter("default")
            optimizer.zero_grad(set_to_none=True)
            scores = action_log_probabilities(model, tokenizer, messages, actions, device)
            loss, expected, penalty = reward_objective(scores, reference_scores, rewards, args.kl_weight)
            loss.backward()
            gradient = torch.nn.utils.clip_grad_norm_(trainable, 1.0, error_if_nonfinite=True)
            optimizer.step()
            result = {
                "step": step + 1, "scope": row["scope"], "language": row["language"],
                "expected_selection": row["selection"], "actions": actions, "rewards": rewards.tolist(),
                "expected_reward": expected.item(), "kl": penalty.item(), "gradient_norm": gradient.item(),
            }
            report.write(json.dumps(result) + "\n")
            report.flush()
            print(json.dumps(result), flush=True)
    destination = args.output / "adapter"
    model.save_pretrained(destination, selected_adapters=["default"])
    tokenizer.save_pretrained(destination)
    original = load_file(args.adapter / "adapter_model.safetensors")
    updated = load_file(destination / "adapter_model.safetensors")
    if original.keys() != updated.keys():
        raise RuntimeError("The reward adapter does not match the supervised adapter structure.")
    changed = sum(not torch.equal(original[name], updated[name]) for name in original)
    print(json.dumps({"updated_tensors": changed, "selections_trained": args.steps}), flush=True)
    if changed == 0:
        raise RuntimeError("Reward training produced no weight changes.")
    if args.validation_sample:
        validation = random.Random(2026).sample(
            splits["validation"], min(args.validation_sample, len(splits["validation"])),
        )
        compare_adapter(model, tokenizer, contract, validation, device, args.output / "validation.jsonl",
                        reference_adapter="supervised")


def main():
    parser = argparse.ArgumentParser(description="Optimize an offline Workspace routing policy with verified rewards.")
    parser.add_argument("--base", required=True, type=Path)
    parser.add_argument("--adapter", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--device", choices=("cpu", "cuda", "xpu"), default="cpu")
    parser.add_argument("--quantize-on-cpu", action="store_true")
    parser.add_argument("--steps", type=int, default=12)
    parser.add_argument("--actions", type=int, default=2)
    parser.add_argument("--learning-rate", type=float, default=5e-5)
    parser.add_argument("--kl-weight", type=float, default=0.1)
    parser.add_argument("--validation-sample", type=int, default=0)
    args = parser.parse_args()
    os.environ.setdefault("HF_HUB_OFFLINE", "1")
    contract, splits = load_examples()
    max_actions = min(len(scope["selections"]) for scope in contract["scopes"].values())
    if (args.steps < 1 or not 2 <= args.actions <= max_actions or args.validation_sample < 0
            or not 0 < args.learning_rate < 1 or not 0 <= args.kl_weight < 10):
        parser.error("Check the step count, number of actions, validation sample, learning rate, and KL weight.")
    verify_checkpoint(args.base, contract)
    reinforce(args, contract, splits)


if __name__ == "__main__":
    main()
