# Workspace chat router fine-tuning

This lab trains a QLoRA adapter for `Qwen/Qwen3-4B-Instruct-2507`. Its output is the Workspace chat JSON object `{"selection":"pending"}` or another allowed selection. The application runs the selected read-only query with the caller's permissions. A question that needs an unavailable filter or operation should produce `clarify`.

The synthetic examples cover workspace and project scope in English, Hindi, and Hinglish. The validation and held-out questions use separate wording. The dataset validator checks for repeated questions within each scope and requires every routing label in each split. The routing contract pins the two system prompts and selection sets used by this training pilot. The serving application has since added project headcount, task totals, due today, and a separate route for explicit people mentions. Measure those capabilities through the Workspace API and browser as part of deployment evaluation.

## Local pilot

Use the original Safetensors checkpoint at the revision in `contract.json` and an isolated environment with accelerator-enabled PyTorch, Transformers, TRL, PEFT, Datasets, Accelerate, and bitsandbytes. Use `xpu` for Intel Arc and `cuda` for an NVIDIA GPU. Training verifies the local checkpoint against the hashes in the contract before writing its adapter.

```powershell
python verification/local-ai/chat-router/router_lab.py validate
python verification/local-ai/chat-router/router_lab.py verify-checkpoint --base D:/ai/qwen3-base
python verification/local-ai/chat-router/router_lab.py train --base D:/ai/qwen3-base --output D:/ai/workspace-router-smoke --device xpu --max-steps 1 --accumulation 1
```

The smoke run checks model loading, a gradient update, and adapter saving. Omit the two smoke overrides for a two-epoch pilot. Use a new output directory for each run.

Use `--quantize-on-cpu` if the accelerator can train with NF4 tensors and its quantization kernel needs a local compiler. The weights are still moved to the accelerator for training.

Use `--device cpu --last-layers 6` for a local pilot when accelerator kernels fail. This freezes the earlier blocks and limits the adapter to six blocks.

Use `--validation-sample 12` to compare predictions with the adapter on and off before exporting. The Transformers probe constrains both runs to the same allowed JSON selections. The Ollama comparison below measures behavior through the serving runtime.

## Offline reinforcement stage

Start with the supervised adapter and run `reward_train.py`. Each question is a one-step decision. The trainer compares a small set of valid query selections, scores the exact expected selection, and penalizes a guess when the question requires clarification. An anchoring penalty limits drift from the supervised adapter. This stage uses the synthetic training split. The model's deployed contract and Workspace permission checks still govern which query can run.

```powershell
python verification/local-ai/chat-router/reward_train.py --base D:/ai/qwen3-base --adapter D:/ai/workspace-router-sft/adapter --output D:/ai/workspace-router-reward --device cpu --steps 2 --validation-sample 3
```

The run writes the reward and gradient for each step, saves a new adapter, verifies that its weights changed, and optionally compares it against the supervised adapter on separate validation questions. Use the application and model evaluation below to decide whether to promote a candidate.

## Evaluation

```powershell
python verification/local-ai/chat-router/router_lab.py evaluate --model qwen3:4b-instruct-2507-q4_K_M --container schach-ai-preview-combined-20261212 --threads 6 --split validation --limit 12 --output D:/ai/workspace-router-baseline.jsonl
```

Use validation cases to select training settings. Use the held-out split without a sample limit for the final comparison. Each result records the expected and actual selection, latency, and any routing violation on a critical case. Direct model evaluation measures routing. The release gate also requires end-to-end checks of the source records, task filters, scopes, and clarifications in Workspace.

Merge the adapter into the original checkpoint with PEFT, export and quantize GGUF, and test the exported model under a separate Ollama tag. Keep the approved model pinned until the candidate passes the accuracy and permission gates.
