"""Run: cd backend && python3 -m unittest test_livekit_token -v   (no database needed)"""
import base64
import hashlib
import hmac
import json
import os
import unittest
from unittest import mock

import livekit_token as lk


def _dec(part: str) -> dict:
    return json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))


class TokenTests(unittest.TestCase):
    def test_signature_and_claims(self):
        tok = lk.make_token("key", "secret", "abc-defg-hij", "user-1", "Ada", ttl=600, now=1000)
        head, body, sig = tok.split(".")
        self.assertEqual(_dec(head), {"alg": "HS256", "typ": "JWT"})
        want = hmac.new(b"secret", f"{head}.{body}".encode(), hashlib.sha256).digest()
        self.assertEqual(base64.urlsafe_b64decode(sig + "=" * (-len(sig) % 4)), want)
        c = _dec(body)
        self.assertEqual((c["iss"], c["sub"], c["name"]), ("key", "user-1", "Ada"))
        self.assertEqual((c["nbf"], c["exp"]), (1000, 1600))
        self.assertEqual(c["video"]["room"], "abc-defg-hij")
        self.assertTrue(c["video"]["roomJoin"])
        self.assertNotIn("secret", tok)

    def test_missing_config_names_the_variables(self):
        with mock.patch.dict(os.environ, {}, clear=True):
            with self.assertRaises(lk.LiveKitNotConfigured) as cm:
                lk.settings()
        for k in ("LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET"):
            self.assertIn(k, str(cm.exception))

    def test_configured(self):
        env = {"LIVEKIT_URL": "wss://x.livekit.cloud", "LIVEKIT_API_KEY": "k", "LIVEKIT_API_SECRET": "s"}
        with mock.patch.dict(os.environ, env, clear=True):
            self.assertEqual(lk.settings()["LIVEKIT_URL"], "wss://x.livekit.cloud")


if __name__ == "__main__":
    unittest.main()
