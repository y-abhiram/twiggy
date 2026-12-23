"""Real Streamable HTTP SDK client; validates public schemas and isolated order flow."""

import asyncio
import argparse
import json
import httpx
from mcp import ClientSession
from mcp.client.streamable_http import streamablehttp_client

TOOLS = {
    "search_restaurants",
    "get_menu",
    "add_to_cart",
    "view_cart",
    "preview_order",
    "place_order",
    "track_order",
    "cancel_order",
}


def result(value):
    if value.isError:
        raise AssertionError(str(value.content))
    return value.structuredContent or json.loads(value.content[0].text)


async def main(base):
    async with httpx.AsyncClient(base_url=base) as http:
        profile = {"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 100000}
        a = (await http.post("/api/eval/token", json=profile)).json()["token"]
        b = (await http.post("/api/eval/token", json=profile)).json()["token"]
        assert (await http.post("/mcp", json={})).status_code == 401
        async with streamablehttp_client(base + "/mcp", headers={"Authorization": "Bearer " + a}) as streams:
            async with ClientSession(streams[0], streams[1]) as client:
                await client.initialize()
                tools = (await client.list_tools()).tools
                assert {t.name for t in tools} == TOOLS
                assert all(t.inputSchema and t.outputSchema for t in tools)
                restaurants = result(await client.call_tool("search_restaurants", {}))["restaurants"]
                menu = result(await client.call_tool("get_menu", {"restaurant_id": restaurants[0]["id"]}))
                dish = menu["dishes"][0]
                cart = result(await client.call_tool("add_to_cart", {"dish_id": dish["id"], "quantity": 1}))
                assert cart["items"] and cart["total"] == dish["price"]
                missing = await client.call_tool("place_order", {"confirmation_id": "invalid"})
                assert missing.isError
                preview = result(await client.call_tool("preview_order", {}))
                placed = result(
                    await client.call_tool("place_order", {"confirmation_id": preview["confirmation_id"]})
                )
                retry = result(
                    await client.call_tool("place_order", {"confirmation_id": preview["confirmation_id"]})
                )
                assert placed["order_id"] == retry["order_id"]
                tracked = result(await client.call_tool("track_order", {"order_id": placed["order_id"]}))
                assert tracked["status"] == "PLACED"
                async with streamablehttp_client(
                    base + "/mcp", headers={"Authorization": "Bearer " + b}
                ) as other_streams:
                    async with ClientSession(other_streams[0], other_streams[1]) as other:
                        await other.initialize()
                        assert result(await other.call_tool("view_cart", {}))["items"] == []
                        assert (
                            await other.call_tool("track_order", {"order_id": placed["order_id"]})
                        ).isError
                        assert (
                            await other.call_tool(
                                "place_order", {"confirmation_id": preview["confirmation_id"]}
                            )
                        ).isError
                cancelled = result(await client.call_tool("cancel_order", {"order_id": placed["order_id"]}))
                assert cancelled["status"] == "CANCELLED"
    print(
        "PASS: 8 typed MCP tools, bearer auth, search/menu/cart, confirmation, retry, isolation, tracking, cancellation."
    )


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--base-url", default="http://localhost:8000")
    asyncio.run(main(p.parse_args().base_url))
