"""Verify a local production stack or deployed HTTPS origins without LLM charges.

Creates isolated evaluation users and one simulated MCP test order, then cancels it.
"""

import argparse
import asyncio
import json
from datetime import datetime, timezone
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlparse
import httpx
from smoke_mcp import main as smoke_mcp

ROOT = Path(__file__).resolve().parents[1]


class Scripts(HTMLParser):
    def __init__(self):
        super().__init__()
        self.sources = []
        self.api_origin = None
        self.image_mode = None

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        if tag == "meta" and attributes.get("name") == "twiggy-api-origin":
            self.api_origin = attributes.get("content")
        if tag == "meta" and attributes.get("name") == "twiggy-image-mode":
            self.image_mode = attributes.get("content")
        if tag == "script":
            source = dict(attrs).get("src")
            if source:
                self.sources.append(source)


def origin(value):
    parsed = urlparse(value)
    if parsed.path not in ("", "/") or parsed.query or parsed.fragment or parsed.username or parsed.password:
        raise argparse.ArgumentTypeError("Use an origin without credentials, path, query or fragment")
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise argparse.ArgumentTypeError("Use an http(s) origin")
    if parsed.scheme != "https" and parsed.hostname not in ("localhost", "127.0.0.1", "::1"):
        raise argparse.ArgumentTypeError("Remote deployments must use HTTPS")
    return value.rstrip("/")


async def main(args):
    checks = []

    async def record(name, check):
        try:
            await check()
            checks.append({"name": name, "passed": True})
        except Exception as exc:
            # Provider keys, bearer tokens and raw transport errors never enter the report.
            checks.append({"name": name, "passed": False, "error_type": type(exc).__name__})
        print(("PASS: " if checks[-1]["passed"] else "FAIL: ") + name, flush=True)

    async with httpx.AsyncClient(timeout=30) as client:

        async def health():
            response = await client.get(args.api_url + "/api/health")
            response.raise_for_status()
            assert response.json()["status"] == "ok"

        await record("api_database_health", health)

        async def cors():
            response = await client.options(
                args.api_url + "/api/chat",
                headers={
                    "Origin": args.web_url,
                    "Access-Control-Request-Method": "POST",
                    "Access-Control-Request-Headers": "authorization,content-type",
                },
            )
            response.raise_for_status()
            assert response.headers.get("access-control-allow-origin") == args.web_url
            assert "authorization" in response.headers.get("access-control-allow-headers", "").lower()

        await record("browser_cors_preflight", cors)

        async def tokens():
            ids = set()
            for diet in ("veg", "jain", "eggetarian", "nonveg", "veg"):
                profile = {"diet": diet, "allergens": ["peanut"], "city": "Bengaluru", "budget": 500}
                response = await client.post(args.api_url + "/api/eval/token", json=profile)
                response.raise_for_status()
                assert set(response.json()) == {"token"}
                headers = {"Authorization": "Bearer " + response.json()["token"]}
                response = await client.get(args.api_url + "/api/profile", headers=headers)
                response.raise_for_status()
                actual = response.json()
                assert actual["id"] not in ids
                ids.add(actual["id"])
                assert all(actual[key] == value for key, value in profile.items())
            assert (await client.get(args.api_url + "/api/cart")).status_code == 401
            assert (await client.post(args.api_url + "/mcp", json={})).status_code == 401

        await record("fresh_eval_users_all_diets_and_bearer_auth", tokens)

        async def frontend():
            response = await client.get(args.web_url)
            response.raise_for_status()
            assert "twiggy" in response.text.lower()
            parser = Scripts()
            parser.feed(response.text)
            urls = [urljoin(args.web_url, source) for source in parser.sources]
            urls = [url for url in urls if urlparse(url).netloc == urlparse(args.web_url).netloc]
            assert urls
            scripts = await asyncio.gather(*(client.get(url) for url in urls))
            for script in scripts:
                script.raise_for_status()
            if parser.api_origin == "same-origin":
                assert args.api_url == args.web_url, "Same-origin UI requires one public API/frontend origin"
            else:
                assert any(args.api_url in script.text for script in scripts)

        await record("frontend_assets_and_compiled_api_origin", frontend)

        async def image():
            page = await client.get(args.web_url)
            page.raise_for_status()
            metadata = Scripts()
            metadata.feed(page.text)
            response = await client.get(
                args.web_url + ("/food/biryani.jpg" if metadata.image_mode == "direct" else "/_next/image"),
                params=None
                if metadata.image_mode == "direct"
                else {
                    "url": "/food/biryani.jpg",
                    "w": 640,
                    "q": 75,
                },
            )
            response.raise_for_status()
            assert response.headers.get("content-type", "").startswith("image/")
            assert len(response.content) > 1000

        await record("production_food_image_serving", image)

        async def mcp():
            await smoke_mcp(args.api_url)

        await record("eight_typed_mcp_tools_full_order_flow_and_isolation", mcp)

    report = {
        "checked_at": datetime.now(timezone.utc).isoformat(),
        "api_url": args.api_url,
        "web_url": args.web_url,
        "all_passed": all(check["passed"] for check in checks),
        "llm_requests": 0,
        "checks": checks,
    }
    target = Path(args.output)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(report, indent=2))
    return 0 if report["all_passed"] else 2


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--api-url", type=origin, default="http://localhost:8000")
    parser.add_argument("--web-url", type=origin, default="http://localhost:3000")
    parser.add_argument("--output", default=str(ROOT / "reports/deployment-check.json"))
    raise SystemExit(asyncio.run(main(parser.parse_args())))
