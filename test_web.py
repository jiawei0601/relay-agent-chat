import unittest
from unittest.mock import patch
from web_worker import Reader, public_url, public_ips, fetch


class WebBoundary(unittest.TestCase):
    def test_only_public_https(self):
        for url in ['file:///private', 'http://example.org','https://a@b.io',
                    'https://host.local','https://example.com:1234', 'https://localhost/']:
            with self.assertRaises(ValueError):
                public_url(url)

    def test_internal_addresses(self):
        for value in ['127.0.0.1','192.168.0.1','10.0.0.1','169.254.169.254',
                      '::1','::ffff:127.0.0.1','fe80::1','224.0.0.1']:
            with self.assertRaises(ValueError):
                public_ips(value)

    def test_recheck_redirect(self):
        with patch('web_worker.socket.getaddrinfo',side_effect=[
            [(0,0,0,0,('1.1.1.1',443))],[(0,0,0,0,('127.0.0.1',443))]]), patch('web_worker.http.client.HTTPSConnection') as conn:
            response=conn.return_value.getresponse.return_value
            response.status=302
            response.getheader.return_value='https://private.example/'
            with self.assertRaises(ValueError):
                fetch('https://example.com')
            self.assertEqual(conn.call_count,1)

    def test_lower_levels_cannot_click_or_read(self):
        for level, tool in [('off','search'), ('search','web'), ('read','click')]:
            with self.assertRaises(ValueError):
                Reader(level).act({'tool':tool})
