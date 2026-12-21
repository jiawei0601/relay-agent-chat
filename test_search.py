import json
import unittest
from unittest.mock import patch

import search


def rss(*rows):
    return "<rss><channel>" + "".join(
        f"<item><title>{title}</title><link>{url}</link><description>text</description></item>"
        for title, url in rows) + "</channel></rss>"


class SearchTests(unittest.TestCase):
    @patch("search._fetch")
    def test_rank_deduplicate_limit(self, fetch):
        fetch.return_value = rss(
            ("Python", "https://a.example.org/"),
            ("Python", "https://a.example.org/"),
            ("irrelevant", "https://other.example.org/"),
            ("Python documentation", "https://docs.python.org/"),
            *[("Python", f"https://host.example.org/{i}") for i in range(9)])
        result = search.search("Python documentation")
        self.assertEqual(len(result), 5)
        self.assertEqual(result[0], {"title": "Python documentation", "url": "https://docs.python.org/", "snippet": "text"})
        self.assertEqual(len(set(r["url"] for r in result)), 5)
        self.assertEqual(fetch.call_count, 1)

    @patch("search._fetch")
    def test_chinese_fallback(self, fetch):
        fetch.side_effect = [rss(("Unrelated", "https://example.org")),
                             json.dumps({"query": {"search": [
                                 {"title": "臺灣高鐵", "snippet": "<b>高鐵</b>", "pageid": 15}]}})]
        result = search.search("台灣高鐵")
        self.assertEqual(result[0]["url"], "https://zh.wikipedia.org/?curid=15")
        self.assertEqual(result[0]["snippet"], "高鐵")

    @patch("search._fetch")
    def test_errors(self, fetch):
        fetch.side_effect = [OSError(), "captcha"]
        with self.assertRaises(RuntimeError):
            search.search("query")
        self.assertEqual(fetch.call_count, 2)
        for value in [" ", None, "x"*251]:
            with self.assertRaises(ValueError):
                search.search(value)
        self.assertEqual(fetch.call_count, 2)

    def test_filter(self):
        for url in ["file:///test", "http://example.org/", "https://localhost/", "https://127.0.0.1/",
                    "https://example.com:8888", "https://user@example.org", "https://abc.internal/",
                    "https://a.com\\@b.com/", "https://[::1]/", "https://evil.com\nfoo"]:
            self.assertFalse(search._acceptable(url), url)
        self.assertIsNone(search._NoRedirect().redirect_request(None))


if __name__ == "__main__":
    unittest.main()
