"""Real shared-cart API/MCP and concurrent edit-versus-freeze regression check."""

import argparse
import asyncio
import httpx
from mcp import ClientSession
from mcp.client.streamable_http import streamablehttp_client
from smoke_mcp import result


async def main(base):
    async with httpx.AsyncClient(base_url=base, timeout=30) as http:
        profile = {"diet": "veg", "allergens": [], "city": "Bengaluru", "budget": 100000}

        async def user():
            response = await http.post("/api/eval/token", json=profile)
            response.raise_for_status()
            return {"Authorization": "Bearer " + response.json()["token"]}

        for _ in range(3):
            host, friend = await user(), await user()
            restaurants = await http.get("/api/restaurants", headers=host)
            restaurant = restaurants.json()["restaurants"][0]
            response = await http.post(
                "/api/groups",
                headers=host,
                json={"restaurant_id": restaurant["id"], "name": "Concurrent lunch", "display_name": "Host"},
            )
            response.raise_for_status()
            group = response.json()
            path = "/api/groups/" + group["id"]
            response = await http.post(
                "/api/groups/join",
                headers=friend,
                json={"invite_token": group["invite_token"], "display_name": "Friend"},
            )
            response.raise_for_status()
            menu = await http.get(path + "/menu", headers=friend)
            dish = next(d for d in menu.json()["dishes"] if d["eligible"])
            response = await http.put(
                path + "/items", headers=friend, json={"dish_id": dish["id"], "quantity": 1}
            )
            response.raise_for_status()
            frozen, edit = await asyncio.gather(
                http.post(path + "/prepare", headers=host, json={}),
                http.put(path + "/items", headers=friend, json={"dish_id": dish["id"], "quantity": 2}),
            )
            frozen.raise_for_status()
            assert edit.status_code in (200, 409)
            group = (await http.get(path, headers=host)).json()
            cart = (await http.get("/api/cart", headers=host)).json()
            expected = 2 if edit.status_code == 200 else 1
            assert group["status"] == "LOCKED"
            assert group["items"][0]["quantity"] == cart["items"][0]["quantity"] == expected
            async with streamablehttp_client(base + "/mcp", headers=host) as streams:
                async with ClientSession(streams[0], streams[1]) as mcp:
                    await mcp.initialize()
                    preview = result(await mcp.call_tool("preview_order", {}))
                    placed = result(
                        await mcp.call_tool("place_order", {"confirmation_id": preview["confirmation_id"]})
                    )
                    retry = result(
                        await mcp.call_tool("place_order", {"confirmation_id": preview["confirmation_id"]})
                    )
                    assert placed["order_id"] == retry["order_id"]
                    assert (
                        await http.get("/api/orders/" + placed["order_id"], headers=friend)
                    ).status_code == 404
                    visible = (await http.get(path, headers=friend)).json()
                    assert visible["status"] == "ORDERED" and visible["order_id"] is None
                    assert (await http.get("/api/orders", headers=friend)).json()["orders"] == []
                    result(await mcp.call_tool("cancel_order", {"order_id": placed["order_id"]}))
    print(
        "PASS: 3 concurrent shared-cart freeze/edit races; matching frozen quantities, real MCP preview/placement/retry, host ownership and cancellation."
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-url", default="http://localhost:8000")
    asyncio.run(main(parser.parse_args().base_url))
