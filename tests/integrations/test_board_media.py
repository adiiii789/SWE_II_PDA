"""show_on_board (backend/integrations/board.py) und Bilder-/GIF-Suche (backend/integrations/media_search.py)."""
import re
import unittest
from html import unescape
from unittest import mock

from backend.integrations import media_search
from backend.integrations.board import BoardTools
from backend.integrations.media_search import MediaError, MediaItem, MediaStore, MediaTools
from backend.views import HtmlView, TemplateView


class MemoryStore:
    def __init__(self):
        self.values = {}

    def get(self, key, default=None):
        return self.values.get(key, default)

    def set(self, key, value):
        self.values[key] = value

    def all(self):
        return dict(self.values)


class BoardToolsTest(unittest.TestCase):
    def setUp(self):
        self.tools = BoardTools()

    def test_fragment_gets_frame_policy_and_own_script(self):
        result = self.tools.call_tool("show_on_board", {"title": "Quiz", "html": "<button>Ja</button>"})
        self.assertIsInstance(result.view, HtmlView)
        html = unescape(result.view.html)   # im Attribut maskiert - der Browser liest dasselbe
        nonce = re.search(r"script-src 'nonce-([^']+)'", html).group(1)
        self.assertIn(f'<script nonce="{nonce}">', html)
        self.assertIn("default-src 'none'", html)
        self.assertIn("<button>Ja</button>", html)
        self.assertIn("board_input", html)
        self.assertIn("<h2>Quiz</h2>", html)

    def test_full_document_keeps_content(self):
        html = self.tools.call_tool("show_on_board", {"title": "x", "html": "<!doctype html><html><head></head>"
                                                                          "<body><p>Hi</p></body></html>"}).view.html
        self.assertLess(html.index("Content-Security-Policy"), html.index("<p>Hi</p>"))
        self.assertLess(html.index("<p>Hi</p>"), html.index("<script nonce="))
        self.assertTrue(html.rstrip().endswith("</html>"))

    def test_table_and_errors(self):
        result = self.tools.call_tool("show_on_board", {"title": "T", "columns": ["A"], "rows": [["1"], "2"]})
        self.assertEqual(result.view, TemplateView("default", {"title": "T", "text": "", "rows": [["1"], ["2"]],
                                                                "columns": ["A"]}))
        self.assertTrue(self.tools.call_tool("show_on_board", {"title": "leer"}).is_error)
        self.assertTrue(self.tools.call_tool("other", {}).is_error)
        self.assertTrue(self.tools.call_tool("show_on_board", {"title": "x", "html": "x" * 200_001}).is_error)
        self.assertEqual([spec.name for spec in self.tools.list_tools()], ["show_on_board"])


class MediaToolsTest(unittest.TestCase):
    def setUp(self):
        self.store = MediaStore()
        self.key = ""
        self.preferences = MemoryStore()
        self.images = mock.Mock(return_value=[{"title": "Katze", "full": "https://a.example/k.jpg",
                                               "thumb": "https://t.example/k.jpg", "width": 800, "height": 600}])
        self.gifs = mock.Mock(return_value=[{"title": "Tanz", "full": "https://g/x.gif", "thumb": "https://g/s.gif"}])
        self.tools = MediaTools(self.store, lambda: self.key, self.preferences, self.images, self.gifs)

    def test_gif_tool_only_with_key(self):
        self.assertEqual([spec.name for spec in self.tools.list_tools()], ["image_search"])
        self.assertTrue(self.tools.call_tool("gif_search", {"query": "x"}).is_error)
        self.key = "abc"
        self.assertEqual([spec.name for spec in self.tools.list_tools()], ["image_search", "gif_search"])

    def test_image_search_shows_grid_and_tells_only_count(self):
        result = self.tools.call_tool("image_search", {"query": "Katzen"})
        self.assertFalse(result.is_error)
        self.assertIn("1 images", result.content)
        self.assertNotIn("Katze", result.content)   # Titel von fremden Seiten gehen nicht ans Modell
        item = result.view.data["items"][0]
        self.assertEqual((item["title"], item["size"], item["src"]), ("Katze", "800×600", "https://t.example/k.jpg"))
        self.assertEqual(self.store.item(item["id"]).full, "https://a.example/k.jpg")

    def test_gif_search_uses_stable_customer_id(self):
        self.key = "abc"
        self.tools.call_tool("gif_search", {"query": "tanz"})
        self.tools.call_tool("gif_search", {"query": "tanz"})
        customers = {call.args[2] for call in self.gifs.call_args_list}
        self.assertEqual(len(customers), 1)
        self.assertEqual(self.preferences.get("media_search")["klipy_customer"], customers.pop())

    def test_errors(self):
        self.assertTrue(self.tools.call_tool("image_search", {"query": " "}).is_error)
        self.images.side_effect = MediaError("weg")
        self.assertEqual(self.tools.call_tool("image_search", {"query": "x"}).content, "weg")
        self.images.side_effect = RuntimeError("ddgs")
        self.assertIn("ddgs", self.tools.call_tool("image_search", {"query": "x"}).content)
        self.images.side_effect = None
        self.images.return_value = []
        self.assertIn("No", self.tools.call_tool("image_search", {"query": "x"}).content)

    def test_store_uses_server_and_falls_back_to_thumbnail(self):
        server = mock.Mock()
        server.url.side_effect = lambda path: "http://127.0.0.1:1" + path + "?k=t"
        self.store.register(server)
        media_id = self.store.add(MediaItem("image", "t", "https://t/x.jpg", "https://f/x.jpg"))
        self.assertEqual(self.store.src(media_id), f"http://127.0.0.1:1/media/{media_id}?k=t")
        handler = server.add_get.call_args.args[1]
        with mock.patch.object(media_search, "fetch_image", return_value=(b"\xff\xd8x", "image/jpeg")) as fetch:
            self.assertEqual(handler(media_id, {}).body, b"\xff\xd8x")
            handler(media_id, {})
            self.assertEqual(fetch.call_count, 1)   # Vorschau aus dem Speicher
        self.assertEqual(handler("unbekannt", {}).status, 404)
        with mock.patch.object(media_search, "fetch_image", side_effect=MediaError("weg")):
            self.assertEqual(self.store.original(media_id)[0], b"\xff\xd8x")   # Original weg -> Vorschau


class SafeLoadingTest(unittest.TestCase):
    def test_only_public_http(self):
        for url in ("file:///etc/passwd", "ftp://example.com/x", "http://127.0.0.1/x", "http://192.168.1.1/x",
                    "http://localhost/x"):
            with self.subTest(url=url), self.assertRaises(MediaError):
                media_search.check_public_url(url)

    def test_only_images(self):
        def opener(data, mime):
            response = mock.MagicMock()
            response.__enter__.return_value = response
            response.read.return_value = data
            response.headers.get_content_type.return_value = mime
            return mock.Mock(open=mock.Mock(return_value=response))

        with mock.patch.object(media_search, "check_public_url", side_effect=lambda url: url):
            with mock.patch.object(media_search, "OPENER", opener(b"GIF89a....", "image/gif")):
                self.assertEqual(media_search.fetch_image("https://x/a.gif", 100)[1], "image/gif")
            with mock.patch.object(media_search, "OPENER", opener(b"<svg/>", "image/svg+xml")):
                with self.assertRaises(MediaError):
                    media_search.fetch_image("https://x/a.svg", 100)
            with mock.patch.object(media_search, "OPENER", opener(b"\x89PNG" + b"x" * 200, "image/png")):
                with self.assertRaises(MediaError):
                    media_search.fetch_image("https://x/a.png", 100)   # zu groß
            with mock.patch.object(media_search, "OPENER", opener(b"\xff\xd8xx", "text/html")):
                with self.assertRaises(MediaError):
                    media_search.fetch_image("https://x/a.jpg", 100)


if __name__ == "__main__":
    unittest.main()
