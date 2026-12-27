"""Run the actual MCP Inspector CLI without printing bearer credentials."""

import json
import os
import subprocess
import httpx


def main():
    base = os.environ.get("TWIGGY_API_URL", "http://localhost:8000")
    with httpx.Client(base_url=base) as http:
        response = http.post(
            "/api/eval/token",
            json={"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 100000},
        )
        response.raise_for_status()
        token = response.json()["token"]

    def inspect(method, name=None, args=None):
        command = [
            "npx",
            "--yes",
            "@modelcontextprotocol/inspector",
            "--cli",
            base + "/mcp",
            "--transport",
            "http",
            "--header",
            "Authorization: Bearer " + token,
            "--method",
            method,
        ]
        if name:
            command += ["--tool-name", name, "--tool-args-json", json.dumps(args or {})]
        process = subprocess.run(command, capture_output=True, text=True, timeout=90)
        if process.returncode:
            stderr = process.stderr.replace(token, "<redacted>")[-500:]
            raise RuntimeError(f"Inspector {method}/{name} failed (exit {process.returncode}): {stderr}")
        value = json.loads(process.stdout)
        if name:
            assert not value.get("isError"), value
            return value.get("structuredContent") or json.loads(value["content"][0]["text"])
        return value

    listing = inspect("tools/list")
    assert len(listing["tools"]) == 8
    search = inspect("tools/call", "search_restaurants")
    menu = inspect("tools/call", "get_menu", {"restaurant_id": search["restaurants"][0]["id"]})
    inspect("tools/call", "add_to_cart", {"dish_id": menu["dishes"][0]["id"], "quantity": 1})
    assert inspect("tools/call", "view_cart")["items"]
    preview = inspect("tools/call", "preview_order")
    order = inspect("tools/call", "place_order", {"confirmation_id": preview["confirmation_id"]})
    assert (
        inspect("tools/call", "track_order", {"order_id": order["order_id"]})["order_id"] == order["order_id"]
    )
    assert inspect("tools/call", "cancel_order", {"order_id": order["order_id"]})["status"] == "CANCELLED"
    print(
        "PASS: MCP Inspector CLI discovered 8 typed tools and completed authenticated search → menu → cart → preview → place → track → cancel."
    )


if __name__ == "__main__":
    main()
