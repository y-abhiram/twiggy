"use client";
import { useEffect, useRef, useState } from "react";
import {
  Users,
  Copy,
  Plus,
  Trash2,
  LockKeyhole,
  ArrowRight,
  LoaderCircle,
} from "lucide-react";
import type { Shop } from "../lib/use-shop";
import type {
  Dish,
  GroupInvitation,
  Restaurant,
  SharedGroup,
} from "../lib/types";
import { ApiError, money, request } from "../lib/api";
import { Dialog, CloseButton, DietMark, Quantity, FoodImage } from "./ui";

export function GroupOrdersDialog({
  shop,
  restaurant,
  invite,
  onClose,
  onCheckout,
  onInviteConsumed,
  onPreferences,
}: {
  shop: Shop;
  restaurant: Restaurant | null;
  invite: string | null;
  onClose: () => void;
  onCheckout: () => void;
  onInviteConsumed: () => void;
  onPreferences: () => void;
}) {
  const [group, setGroup] = useState<SharedGroup | null>(null);
  const [mine, setMine] = useState<SharedGroup[]>([]);
  const [invitation, setInvitation] = useState<GroupInvitation | null>(null);
  const [menu, setMenu] = useState<Dish[]>([]);
  const [name, setName] = useState("A meal together");
  const [displayName, setDisplayName] = useState(
    shop.profile.name === "Guest" ? "" : shop.profile.name,
  );
  const [restaurantId, setRestaurantId] = useState(restaurant?.id || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [replace, setReplace] = useState(false);
  const [link, setLink] = useState("");
  const epoch = useRef(0);
  const busyRef = useRef(false);
  const tokenRef = useRef(shop.token);
  tokenRef.current = shop.token || tokenRef.current;
  const host = group?.owner_id === shop.profile.id;
  const groupId = group?.id;

  useEffect(() => {
    let alive = true;
    if (invite)
      request<GroupInvitation>(
        "/api/groups/invite/" + encodeURIComponent(invite),
      )
        .then((data) => {
          if (alive) setInvitation(data);
        })
        .catch((e: Error) => {
          if (alive) setError(e.message);
        });
    return () => {
      alive = false;
    };
  }, [invite]);
  useEffect(() => {
    let alive = true;
    if (shop.token)
      request<{ groups: SharedGroup[] }>("/api/groups", shop.token)
        .then((data) => {
          if (!alive) return;
          setMine(data.groups);
          if (!restaurant && !invite && !groupId) {
            const active = data.groups.find(
              (g) => g.status === "OPEN" || g.status === "LOCKED",
            );
            if (active) setGroup(active);
          }
        })
        .catch(() => {});
    return () => {
      alive = false;
    };
  }, [shop.token, restaurant, invite, groupId]);
  useEffect(() => {
    if (!groupId) return;
    let alive = true;
    const update = async () => {
      if (busyRef.current || !tokenRef.current) return;
      const generation = epoch.current;
      try {
        const [next, dishes] = await Promise.all([
          request<SharedGroup>(`/api/groups/${groupId}`, tokenRef.current),
          request<{ dishes: Dish[] }>(
            `/api/groups/${groupId}/menu`,
            tokenRef.current,
          ),
        ]);
        if (alive && generation === epoch.current && !busyRef.current) {
          setGroup(next);
          setMenu(dishes.dishes);
        }
      } catch (e) {
        if (alive && !busyRef.current) setError((e as Error).message);
      }
    };
    void update();
    const timer = setInterval(update, 3000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [groupId]);

  async function run(
    action: (token: string) => Promise<SharedGroup | null>,
    refresh = false,
  ) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    epoch.current++;
    try {
      const token = await shop.ensureAuth();
      tokenRef.current = token;
      const next = await action(token);
      setGroup(next);
      if (refresh) await shop.refresh(token);
    } catch (e) {
      if (e instanceof ApiError && e.code === "CART_NOT_EMPTY")
        setReplace(true);
      else setError((e as Error).message);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  const post = (path: string, token: string, body?: unknown) =>
    request<SharedGroup>(path, token, {
      method: "POST",
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  async function prepare(replaceCart = false) {
    if (!group) return;
    setReplace(false);
    await run(
      (token) =>
        post(`/api/groups/${group.id}/prepare`, token, {
          replace_cart: replaceCart,
        }),
      true,
    );
  }
  async function edit(
    dishId: string,
    quantity: number,
    contributorId?: string,
  ) {
    if (!group) return;
    await run((token) =>
      request<SharedGroup>(`/api/groups/${group.id}/items`, token, {
        method: "PUT",
        body: JSON.stringify({
          dish_id: dishId,
          quantity,
          contributor_id: contributorId,
        }),
      }),
    );
  }
  async function copyInvite() {
    if (!group?.invite_token) return;
    if (group.invite_expires_at * 1000 <= Date.now()) {
      shop.notify(
        "This invitation has expired. Refresh the link before sharing it.",
        "error",
      );
      return;
    }
    const url = `${window.location.origin}/?group=${encodeURIComponent(group.invite_token)}`;
    setLink(url);
    try {
      await navigator.clipboard.writeText(url);
      shop.notify("Invitation link copied. Share it with your friends.");
    } catch {
      shop.notify("Copy the invitation from the link field.");
    }
  }
  return (
    <Dialog title="Group order" onClose={onClose} wide kind="group">
      <header className="shared-header">
        <div>
          <span className="overline">
            <Users size={14} /> BETTER TOGETHER
          </span>
          <h2>{group?.name || "Order with your people"}</h2>
          <p>
            {group
              ? `${group.restaurant_name} · ${group.city}`
              : "Everyone adds their favourites. The host confirms one order."}
          </p>
        </div>
        <CloseButton onClick={onClose} label="Close group order" />
      </header>
      <div className="shared-body">
        {error && (
          <p className="shared-error" role="alert">
            {error}
          </p>
        )}
        {!group && invite && (
          <section className="shared-join">
            <h3>{invitation?.name || "A seat at the table"}</h3>
            {invitation && (
              <p>
                {invitation.restaurant_name} · {invitation.city} ·{" "}
                {invitation.member_count} people
              </p>
            )}
            <p>
              Your saved diet and allergens will apply to this shared cart.
              Delivery is managed by the host.
            </p>
            <button className="shared-preferences" onClick={onPreferences}>
              Edit my diet and allergen preferences
            </button>
            <label>
              Your name
              <input
                aria-label="Your name for the group"
                value={displayName}
                maxLength={60}
                onChange={(e) => setDisplayName(e.target.value)}
              />
            </label>
            <button
              className="primary-btn"
              disabled={busy || !invitation || !displayName.trim()}
              onClick={() =>
                run(async (token) => {
                  const next = await post("/api/groups/join", token, {
                    invite_token: invite,
                    display_name: displayName,
                  });
                  onInviteConsumed();
                  return next;
                })
              }
            >
              Join shared cart <ArrowRight size={16} />
            </button>
          </section>
        )}
        {!group && !invite && (
          <>
            {mine.length > 0 && (
              <section className="shared-existing">
                <h3>Your shared carts</h3>
                {mine.slice(0, 6).map((g) => (
                  <button
                    key={g.id}
                    onClick={() => {
                      setGroup(g);
                      setError("");
                    }}
                  >
                    <span>
                      {g.name}
                      <small>
                        {g.restaurant_name} · {g.status.toLowerCase()}
                      </small>
                    </span>
                    <ArrowRight size={16} />
                  </button>
                ))}
              </section>
            )}
            <form
              className="shared-create"
              onSubmit={(event) => {
                event.preventDefault();
                void run((token) =>
                  post("/api/groups", token, {
                    restaurant_id: restaurantId,
                    name,
                    display_name: displayName,
                  }),
                );
              }}
            >
              <h3>Start a shared cart</h3>
              <label>
                Restaurant
                <select
                  aria-label="Group restaurant"
                  required
                  value={restaurantId}
                  onChange={(e) => setRestaurantId(e.target.value)}
                >
                  <option value="">Choose a restaurant</option>
                  {shop.restaurants.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Group name
                <input
                  aria-label="Group name"
                  value={name}
                  maxLength={80}
                  required
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <label>
                Your name
                <input
                  aria-label="Your name for the group"
                  value={displayName}
                  maxLength={60}
                  required
                  onChange={(e) => setDisplayName(e.target.value)}
                />
              </label>
              <button
                className="primary-btn"
                disabled={
                  busy || !restaurantId || !name.trim() || !displayName.trim()
                }
              >
                Create shared cart <Users size={16} />
              </button>
            </form>
          </>
        )}
        {group && (
          <>
            <div className="shared-members">
              <Users size={16} />
              {group.members.map((m) => (
                <span key={m.user_id}>
                  {m.name}
                  {m.is_host ? " · Host" : ""}
                </span>
              ))}
              <small>Updates every few seconds</small>
            </div>
            <p className="safe-note">{group.safety_note}</p>
            {host && group.status === "OPEN" && (
              <section className="shared-invite">
                <button className="secondary-btn" onClick={copyInvite}>
                  <Copy size={15} /> Copy invitation link
                </button>
                <button
                  disabled={busy}
                  onClick={() =>
                    run((token) =>
                      post(`/api/groups/${group.id}/invite`, token),
                    )
                  }
                >
                  Refresh invitation
                </button>
                {(link || group.invite_token) && (
                  <input
                    aria-label="Group invitation link"
                    readOnly
                    value={
                      group.invite_token && typeof window !== "undefined"
                        ? `${window.location.origin}/?group=${encodeURIComponent(group.invite_token)}`
                        : link
                    }
                    onFocus={(event) => event.target.select()}
                  />
                )}
                <small>
                  New friends can join with this link for 24 hours. Refreshing
                  it invalidates the old link.
                </small>
              </section>
            )}
            <section className="shared-cart">
              <h3>
                The shared table <span>{money(group.total)}</span>
              </h3>
              {!group.items.length ? (
                <p>No dishes yet. Pick something everyone can enjoy.</p>
              ) : (
                group.items.map((item) => (
                  <article
                    className="shared-line"
                    key={item.contributor_id + item.dish_id}
                  >
                    <div>
                      <strong>{item.name}</strong>
                      <small>
                        Added by {item.contributor} · {money(item.unit_price)}{" "}
                        each
                      </small>
                      {item.blocked_reason && (
                        <p role="alert">{item.blocked_reason}</p>
                      )}
                    </div>
                    <div>
                      {item.can_edit && group.status === "OPEN" ? (
                        <Quantity
                          name={`group ${item.name}`}
                          value={item.quantity}
                          disabled={busy}
                          onChange={(n) => edit(item.dish_id, n)}
                        />
                      ) : (
                        <span>{item.quantity} ×</span>
                      )}
                      <strong>{money(item.line_total)}</strong>
                      {item.can_remove && group.status === "OPEN" && (
                        <button
                          aria-label={`Remove ${item.contributor}’s ${item.name}`}
                          disabled={busy}
                          onClick={() =>
                            edit(item.dish_id, 0, item.contributor_id)
                          }
                        >
                          <Trash2 size={15} />
                        </button>
                      )}
                    </div>
                  </article>
                ))
              )}
            </section>
            {group.status === "LOCKED" && (
              <p className="shared-locked">
                <LockKeyhole size={16} /> The host is reviewing this cart.
                Changes are paused until it is reopened.
              </p>
            )}
            {group.status === "ORDERED" && (
              <p className="shared-locked">
                The host confirmed this order. Current status:{" "}
                {group.order_status?.replaceAll("_", " ").toLowerCase()}.
              </p>
            )}
            {replace && (
              <section className="shared-replace" role="alert">
                <p>
                  Your personal cart has items. Replace it with this shared cart
                  for checkout?
                </p>
                <button
                  className="primary-btn"
                  disabled={busy}
                  onClick={() => prepare(true)}
                >
                  Yes, replace my personal cart
                </button>
                <button
                  className="secondary-btn"
                  onClick={() => setReplace(false)}
                >
                  Keep personal cart
                </button>
              </section>
            )}
            {group.status === "OPEN" && (
              <section className="shared-menu">
                <h3>Choose for the table</h3>
                <p>
                  Only dishes that fit every member’s preferences can be added.
                </p>
                <div>
                  {menu
                    .filter((d) => d.eligible)
                    .map((dish) => {
                      const own = group.items.find(
                        (item) =>
                          item.contributor_id === shop.profile.id &&
                          item.dish_id === dish.id,
                      );
                      return (
                        <article key={dish.id}>
                          <FoodImage name={dish.name} />
                          <div>
                            <DietMark type={dish.veg_type} />
                            <strong>{dish.name}</strong>
                            <small>
                              {money(dish.price)} · Spice {dish.spice_level}/5
                            </small>
                          </div>
                          <button
                            className="add-btn"
                            aria-label={`Add ${dish.name} to shared cart`}
                            disabled={busy}
                            onClick={() =>
                              edit(dish.id, (own?.quantity || 0) + 1)
                            }
                          >
                            Add <Plus size={13} />
                          </button>
                        </article>
                      );
                    })}
                </div>
                {menu.length > 0 && !menu.some((d) => d.eligible) && (
                  <p>
                    No current dishes fit everyone’s saved preferences. Try
                    another restaurant.
                  </p>
                )}
              </section>
            )}
            <footer className="shared-actions">
              {host && group.status === "OPEN" && (
                <button
                  className="primary-btn"
                  disabled={busy || !group.can_prepare}
                  onClick={() => prepare()}
                >
                  Lock cart for review <ArrowRight size={16} />
                </button>
              )}
              {host && group.status === "LOCKED" && (
                <>
                  <button
                    className="primary-btn"
                    disabled={busy}
                    onClick={async () => {
                      try {
                        await shop.refresh();
                        onClose();
                        onCheckout();
                      } catch (e) {
                        setError((e as Error).message);
                      }
                    }}
                  >
                    Continue to checkout <ArrowRight size={16} />
                  </button>
                  <button
                    className="secondary-btn"
                    disabled={busy}
                    onClick={() =>
                      run(
                        (token) =>
                          post(`/api/groups/${group.id}/reopen`, token),
                        true,
                      )
                    }
                  >
                    Reopen shared cart
                  </button>
                </>
              )}
              {host && ["OPEN", "LOCKED"].includes(group.status) && (
                <button
                  disabled={busy}
                  onClick={() =>
                    run(
                      (token) => post(`/api/groups/${group.id}/close`, token),
                      true,
                    )
                  }
                >
                  Close shared cart
                </button>
              )}
              {!host && group.status === "OPEN" && (
                <button
                  disabled={busy}
                  onClick={() =>
                    run(async (token) => {
                      await request(`/api/groups/${group.id}/leave`, token, {
                        method: "POST",
                      });
                      onClose();
                      return null;
                    })
                  }
                >
                  Leave shared cart
                </button>
              )}
              {busy && <LoaderCircle className="spin" size={17} />}
            </footer>
          </>
        )}
      </div>
    </Dialog>
  );
}
