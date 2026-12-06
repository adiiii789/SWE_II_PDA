"""Neu aus der Toolbar: Ollama-Cloud, Denkmodus, Claude API, als Text geschriebene Werkzeugaufrufe, Webseiten der
Runde, Zusatz zur Systemanweisung (Figur)."""
import unittest
from types import SimpleNamespace
from unittest import mock

from backend.assistant.claude_api import ClaudeApiAssistant, ClaudeApiError, ClaudeApiModel, _messages_to_claude
from backend.assistant.llm import ChatMessage, ModelResponse, ToolCall
from backend.assistant.model_assistant import _page_candidates, calls_written_as_text
from backend.assistant.ollama import OllamaClient, OllamaError, OllamaModel
from backend.assistant.ollama_assistant import OllamaAssistant, OllamaCloudAssistant
from backend.assistant.tools import ToolResult, ToolSpec
from tests.assistant.test_settings import MemoryStore

SEARCH = ToolSpec("web_search", "", {"type": "object", "required": ["query"],
                                     "properties": {"query": {"type": "string"}, "max_results": {"type": "integer"}}})


class TextCallsTest(unittest.TestCase):
    def test_forms(self):
        self.assertEqual(calls_written_as_text('[web_search query="Wetter" max_results=3]', [SEARCH]),
                         (ToolCall("web_search", {"query": "Wetter", "max_results": 3}),))
        self.assertEqual(calls_written_as_text('web_search("Katzen")', [SEARCH]),
                         (ToolCall("web_search", {"query": "Katzen"}),))
        self.assertEqual(calls_written_as_text('[web_search {"query": "x"}]', [SEARCH]),
                         (ToolCall("web_search", {"query": "x"}),))
        self.assertEqual(calls_written_as_text("[geste.winken] [1] other_tool(x)", [SEARCH]), ())

    def test_page_candidates(self):
        log = [(ToolCall("web_search", {"query": "x"}),
                ToolResult("1. A\n   https://a.example/x.\n2. B\n   https://b.example/y")),
               (ToolCall("web_fetch", {"url": "https://read.example/"}), ToolResult("Text")),
               (ToolCall("web_fetch", {"url": "https://fail.example/"}), ToolResult("weg", is_error=True))]
        self.assertEqual(_page_candidates(log), ("https://read.example/", "https://a.example/x", "https://b.example/y"))


class FakeModel:
    """Antwortet erst mit Text, der einen Werkzeugaufruf enthält, dann mit der Antwort."""

    def __init__(self, answers):
        self.answers = list(answers)
        self.name = "klein"
        self.think = None
        self.systems = []

    def chat(self, messages, tools=()):
        self.systems.append(messages[0].content)
        return ModelResponse(ChatMessage("assistant", self.answers.pop(0)))

    def selectable(self):
        return ["klein"]

    def available_models(self):
        return []


class OllamaAssistantTest(unittest.TestCase):
    def test_text_call_is_run_and_extras_and_think_applied(self):
        model = FakeModel(['[web_search query="Wetter Berlin"]', "Sonnig."])
        tools = mock.Mock()
        tools.list_tools.return_value = [SEARCH]
        tools.call_tool.return_value = ToolResult("1. Wetter\n   https://wetter.example/berlin")
        store = MemoryStore()
        store.set("think_mode", True)
        store.set("character", {"mode": "internal"})   # App-Zustand, kein Wissen über den Nutzer
        assistant = OllamaAssistant(model, tools, store, extra_instructions=lambda: "FIGUR-ANLEITUNG")
        reply = assistant.reply("Wie wird das Wetter?")
        self.assertEqual(reply.text, "Sonnig.")
        tools.call_tool.assert_called_once_with("web_search", {"query": "Wetter Berlin"})
        self.assertEqual(reply.pages, ("https://wetter.example/berlin",))
        self.assertTrue(model.think)
        self.assertIn("FIGUR-ANLEITUNG", model.systems[0])
        self.assertNotIn("character", model.systems[0])

    def test_broken_extra_does_not_stop_reply(self):
        model = FakeModel(["Hallo"])
        tools = mock.Mock()
        tools.list_tools.return_value = []
        assistant = OllamaAssistant(model, tools, MemoryStore(), extra_instructions=mock.Mock(side_effect=OSError))
        self.assertEqual(assistant.reply("Hi").text, "Hallo")


class OllamaCloudTest(unittest.TestCase):
    def test_without_key_no_models_and_no_request(self):
        client = OllamaClient(10, 1, "https://ollama.example", api_key=lambda: "")
        with mock.patch.object(client, "get") as get:
            self.assertEqual(OllamaModel(client, cloud=True).available_models(), [])
            get.assert_not_called()
        assistant = OllamaCloudAssistant(OllamaModel(client, cloud=True), mock.Mock(), MemoryStore())
        self.assertIn("API-Schlüssel", assistant.reply("Hallo").text)
        self.assertIsNone(assistant.preload_model())

    def test_with_key_all_models_are_cloud_and_sent_with_bearer(self):
        client = OllamaClient(10, 1, "https://ollama.example/", api_key=lambda: "k")
        self.assertEqual(client.base_url, "https://ollama.example")
        self.assertEqual(client._headers(), {"Authorization": "Bearer k"})
        with mock.patch.object(client, "get", return_value={"models": [{"name": "gpt-oss:120b"}]}):
            models = OllamaModel(client, cloud=True).available_models()
        self.assertEqual([(m.name, m.cloud, m.supports_tools) for m in models], [("gpt-oss:120b", True, True)])

    def test_think_is_sent_and_dropped_for_models_without(self):
        client = mock.Mock()
        client.get.return_value = {"models": [{"name": "m", "capabilities": ["tools"]}]}
        bodies = []
        answers = [OllamaError("model does not support thinking"), {"message": {"content": "ok"}},
                   {"message": {"content": "ok"}}]

        def post(path, body):
            bodies.append(dict(body))
            answer = answers.pop(0)
            if isinstance(answer, Exception):
                raise answer
            return answer

        client.post.side_effect = post
        model = OllamaModel(client)
        model.name, model.think = "m", True
        self.assertEqual(model.chat([ChatMessage("user", "x")]).message.content, "ok")
        self.assertTrue(bodies[0]["think"])
        self.assertNotIn("think", bodies[1])
        model.chat([ChatMessage("user", "x")])
        self.assertNotIn("think", bodies[2])   # gemerkt


class ClaudeApiTest(unittest.TestCase):
    def test_without_key(self):
        model = ClaudeApiModel(["claude-opus-5-5"], lambda: "")
        self.assertEqual(model.available_models(), [])
        with self.assertRaises(ClaudeApiError):
            model._get_client()
        assistant = ClaudeApiAssistant(model, mock.Mock(), MemoryStore())
        self.assertIn("API-Schlüssel", assistant.reply("Hallo").text)

    def test_messages_and_tool_results(self):
        messages = [ChatMessage("system", "S"), ChatMessage("user", "Wetter?"),
                    ChatMessage("assistant", "", (ToolCall("web_search", {"query": "x"}, "t1"),
                                                  ToolCall("web_fetch", {"url": "u"}))),
                    ChatMessage("tool", "A", tool_name="web_search", tool_call_id="t1"),
                    ChatMessage("tool", "B", tool_name="web_fetch"),
                    ChatMessage("assistant", "Sonnig", provider_content={"claude_api": [{"type": "text", "text": "Sonnig"}]})]
        converted = _messages_to_claude(messages)
        self.assertEqual(converted[0], {"role": "user", "content": "Wetter?"})
        self.assertEqual([block["id"] for block in converted[1]["content"]], ["t1", "call_2_1"])
        self.assertEqual([block["tool_use_id"] for block in converted[2]["content"]], ["t1", "call_2_1"])
        self.assertEqual(converted[3], {"role": "assistant", "content": [{"type": "text", "text": "Sonnig"}]})

    def test_missing_package_is_reported(self):
        # anthropic ist optional (requirements-claude.txt) - ohne Paket eine verständliche Meldung, kein ImportError
        model = ClaudeApiModel(["claude-opus-5-5"], lambda: "k")
        model.name = "claude-opus-5-5"
        with mock.patch.dict("sys.modules", {"anthropic": None}):
            with self.assertRaisesRegex(ClaudeApiError, "pip install anthropic"):
                model.chat([ChatMessage("user", "x")])

    def test_chat_with_fake_client(self):
        block_text = SimpleNamespace(type="text", text="Hallo")
        block_tool = SimpleNamespace(type="tool_use", name="web_search", input={"query": "x"}, id="t9")
        response = SimpleNamespace(content=[block_text, block_tool], stop_reason="tool_use", model="claude-opus-5-5",
                                   usage=SimpleNamespace(input_tokens=1, cache_read_input_tokens=0, output_tokens=1))
        client = mock.Mock()
        client.beta.messages.create.return_value = response
        model = ClaudeApiModel(["claude-opus-5-5"], lambda: "k")
        model._client, model._client_key = client, "k"
        model.name, model.think = "claude-opus-5-5", True
        result = model.chat([ChatMessage("system", "S"), ChatMessage("user", "x")], [SEARCH])
        self.assertEqual(result.message.tool_calls, (ToolCall("web_search", {"query": "x"}, "t9"),))
        kwargs = client.beta.messages.create.call_args.kwargs
        self.assertEqual(kwargs["output_config"], {"effort": "high"})
        self.assertEqual(kwargs["fallbacks"], "default")
        self.assertEqual(kwargs["system"], "S")
        self.assertEqual(kwargs["tools"][0]["input_schema"]["type"], "object")
        response.stop_reason = "refusal"
        with self.assertRaises(ClaudeApiError):
            model.chat([ChatMessage("user", "x")])


if __name__ == "__main__":
    unittest.main()
