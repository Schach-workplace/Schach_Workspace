import importlib.util
import random
import unittest
from types import SimpleNamespace

from reward_train import (
    CONFUSING_ROUTES, action_log_probabilities, candidate_actions, reward_objective, routing_reward,
    training_order,
)
from router_lab import constrained_reply, load_examples


class RoutingRewardTests(unittest.TestCase):
    def test_clarification_is_the_only_correct_action_for_a_critical_question(self):
        row = {"selection": "clarify", "critical": True}
        allowed = ["clarify", "pending", "overdue"]
        self.assertEqual(routing_reward(row, "clarify", allowed), 1)
        self.assertEqual(routing_reward(row, "pending", allowed), -2)
        self.assertEqual(routing_reward(row, "invented", allowed), -2)

    def test_correct_query_beats_clarification_and_the_wrong_query(self):
        row = {"selection": "pending", "critical": False}
        allowed = ["clarify", "pending", "overdue"]
        self.assertGreater(routing_reward(row, "pending", allowed), routing_reward(row, "clarify", allowed))
        self.assertGreater(routing_reward(row, "clarify", allowed), routing_reward(row, "overdue", allowed))

    def test_comparison_is_limited_to_actions_in_scope(self):
        allowed = ["clarify", "in_progress", "pending"]
        row = {"selection": "in_progress", "critical": False}
        actions = candidate_actions(row, allowed, 2, random.Random(7))
        self.assertEqual(set(actions), {"in_progress", "pending"})

    def test_critical_negative_cycle_covers_each_legal_route_after_hard_negatives(self):
        contract, _ = load_examples()
        for scope, settings in contract["scopes"].items():
            with self.subTest(scope=scope):
                row = {"selection": "clarify", "scope": scope, "critical": True}
                allowed = settings["selections"]
                rotation = {}
                randomizer = random.Random(7)
                hard_negatives = set(CONFUSING_ROUTES["clarify"]).intersection(allowed)

                def next_negative():
                    actions = candidate_actions(row, allowed, 2, randomizer, rotation)
                    self.assertIn("clarify", actions)
                    return next(action for action in actions if action != "clarify")

                cycle = [next_negative() for _ in range(len(allowed) - 1)]
                self.assertEqual(set(cycle[:len(hard_negatives)]), hard_negatives)
                self.assertEqual(set(cycle), set(allowed) - {"clarify"})
                self.assertEqual(next_negative(), cycle[0])

    def test_negative_cycles_are_independent_for_scope_and_expected_label(self):
        allowed = ["clarify", "pending", "blocked"]
        rotation = {}
        randomizer = random.Random(7)

        def actions(scope, selection):
            row = {"scope": scope, "selection": selection, "critical": selection == "clarify"}
            return set(candidate_actions(row, allowed, 2, randomizer, rotation))

        self.assertEqual(actions("project", "clarify"), {"clarify", "pending"})
        self.assertEqual(actions("workspace", "clarify"), {"clarify", "pending"})
        self.assertIn("pending", actions("project", "pending"))
        self.assertEqual(actions("project", "clarify"), {"clarify", "blocked"})
        self.assertEqual(actions("workspace", "clarify"), {"clarify", "blocked"})

    def test_wider_groups_do_not_repeat_an_action_when_the_cycle_wraps(self):
        row = {"scope": "project", "selection": "clarify", "critical": True}
        allowed = ["clarify", "pending", "blocked", "review"]
        rotation = {}
        randomizer = random.Random(7)
        groups = [candidate_actions(row, allowed, 3, randomizer, rotation) for _ in range(2)]
        self.assertTrue(all(len(set(actions)) == 3 for actions in groups))
        self.assertEqual(set().union(*groups), set(allowed))

    def test_training_interleaves_critical_and_ordinary_examples(self):
        rows = [{"critical": flag, "id": i} for i, flag in enumerate([True, True, False, False])]
        ordered = training_order(rows, random.Random(7))
        self.assertEqual([row["critical"] for row in ordered], [True, False, True, False])
        self.assertEqual({row["id"] for row in ordered}, set(range(4)))

    @unittest.skipUnless(importlib.util.find_spec("torch"), "PyTorch required for a gradient check")
    def test_gradient_moves_probability_toward_the_higher_reward(self):
        import torch

        scores = torch.tensor([0.0, 0.0], requires_grad=True)
        rewards = torch.tensor([-2.0, 1.0])
        loss, expected, penalty = reward_objective(scores, scores.detach(), rewards, 0.1)
        loss.backward()
        self.assertAlmostEqual(expected.item(), -0.5)
        self.assertAlmostEqual(penalty.item(), 0)
        self.assertGreater(scores.grad[0].item(), 0)
        self.assertLess(scores.grad[1].item(), 0)

    @unittest.skipUnless(importlib.util.find_spec("torch"), "PyTorch required for a token scoring check")
    def test_action_scores_exclude_prompt_and_padding_tokens(self):
        import torch

        class Tokenizer:
            eos_token_id = 6
            pad_token_id = 0

            def apply_chat_template(self, messages, **kwargs):
                return "prompt"

            def encode(self, text, **kwargs):
                if text == "prompt":
                    return [1, 2]
                return [3] if "pending" in text else [4, 5]

        def next_token_model(input_ids, attention_mask, logits_to_keep, **kwargs):
            self.assertEqual(attention_mask.tolist(), [[1, 1, 1, 1, 0], [1, 1, 1, 1, 1]])
            logits = torch.zeros((*input_ids.shape, 8))
            logits[:, :-1].scatter_(2, input_ids[:, 1:].unsqueeze(-1), 2.0)
            return SimpleNamespace(logits=logits[:, -logits_to_keep:])

        scores = action_log_probabilities(next_token_model, Tokenizer(), [], ["pending", "clarify"], "cpu")
        token_score = torch.tensor([2.0] + [0.0] * 7).log_softmax(dim=0)[0].item()
        self.assertAlmostEqual(scores[0].item(), 2 * token_score, places=5)
        self.assertAlmostEqual(scores[1].item(), 3 * token_score, places=5)

    @unittest.skipUnless(importlib.util.find_spec("torch"), "PyTorch required for a constrained decoding check")
    def test_constrained_comparator_permits_only_prefixes_of_allowed_json(self):
        import torch

        class Inputs(dict):
            @property
            def input_ids(self):
                return self["input_ids"]

        class Tokenizer:
            eos_token_id = 6

            def encode(self, text, **kwargs):
                return [2, 3, 5] if "pending" in text else [2, 4]

            def decode(self, tokens, **kwargs):
                return '{"selection": "clarify"}' if tokens.tolist() == [2, 4, 6] else ""

        def generate(input_ids, prefix_allowed_tokens_fn, eos_token_id, **kwargs):
            prefix = input_ids[0].tolist()
            self.assertEqual(prefix_allowed_tokens_fn(0, torch.tensor(prefix)), [2])
            self.assertEqual(prefix_allowed_tokens_fn(0, torch.tensor(prefix + [2])), [3, 4])
            self.assertEqual(prefix_allowed_tokens_fn(0, torch.tensor(prefix + [2, 4])), [eos_token_id])
            return torch.tensor([prefix + [2, 4, eos_token_id]])

        model = SimpleNamespace(generate=generate)
        inputs = Inputs(input_ids=torch.tensor([[1, 7]]))
        self.assertEqual(
            constrained_reply(model, Tokenizer(), inputs, ["pending", "clarify"]),
            '{"selection": "clarify"}',
        )


if __name__ == "__main__":
    unittest.main()
