"use client";

import { localStore, sessionStore } from "./storage";
import { useState, useEffect, useRef, useCallback } from "react";
import {
  API,
  request,
  profileData,
  catalogueParams,
  consumeSSE,
  ApiError,
} from "./api";
import {
  INITIAL,
  EMPTY_CART,
  CITY_COORDS,
  type Profile,
  type ProfileData,
  type Restaurant,
  type Dish,
  type Cart,
  type Order,
  type Preview,
  type Filters,
  type Message,
  type Provider,
  type ProviderId,
  type Conversation,
} from "./types";

export function useShop() {
  const [profile, setProfile] = useState<Profile>(INITIAL),
    [token, setToken] = useState(""),
    [ready, setReady] = useState(false);
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]),
    [total, setTotal] = useState(0),
    [loading, setLoading] = useState(true),
    [picks, setPicks] = useState<Dish[]>([]);
  const [filters, setFilters] = useState<Filters>({
    query: "",
    cuisine: "",
    rating: false,
    budget: false,
    fast: false,
    sort: "recommended",
  });
  const [cart, setCart] = useState<Cart>(EMPTY_CART),
    [orders, setOrders] = useState<Order[]>([]),
    [favourites, setFavourites] = useState<string[]>([]);
  const [selected, setSelected] = useState<{
      restaurant: Restaurant;
      dishes: Dish[];
    } | null>(null),
    [menuLoading, setMenuLoading] = useState(false),
    [cartBusy, setCartBusy] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null),
    [conversation, setConversation] = useState<string | null>(null),
    [messages, setMessages] = useState<Message[]>([]),
    [chatBusy, setChatBusy] = useState(false),
    [approvalRequired, setApprovalRequired] = useState(false);
  const [chatLanguage, setChatLanguage] = useState<"en" | "hinglish">("en");
  const [provider, setProvider] = useState<ProviderId>("groq"),
    [providers, setProviders] = useState<Provider[]>([]),
    [conversations, setConversations] = useState<Conversation[]>([]);
  const [memory, setMemory] = useState<
    { dish_id: string; dish: string; restaurant: string; quantity: number }[]
  >([]);
  const [switchDish, setSwitchDish] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    text: string;
    kind: "success" | "error";
  } | null>(null);
  const tokenRef = useRef(""),
    profileRef = useRef(profile),
    authRef = useRef<Promise<string> | null>(null),
    abortRef = useRef<AbortController | null>(null);
  profileRef.current = profile;
  const notify = useCallback(
    (text: string, kind: "success" | "error" = "success") =>
      setNotice({ text, kind }),
    [],
  );
  useEffect(() => {
    if (notice) {
      const t = setTimeout(() => setNotice(null), 6500);
      return () => clearTimeout(t);
    }
  }, [notice]);
  const refresh = useCallback(async (t = tokenRef.current) => {
    if (!t) return;
    const [c, o, f, m, v] = await Promise.all([
      request<Cart>("/api/cart", t),
      request<{ orders: Order[] }>("/api/orders", t),
      request<{ restaurant_ids: string[] }>("/api/favourites", t),
      request<{ recent_safe_favourites: typeof memory }>("/api/memory", t),
      request<{ conversations: Conversation[] }>("/api/conversations", t),
    ]);
    setCart(c);
    setOrders(o.orders);
    setFavourites(f.restaurant_ids);
    setMemory(m.recent_safe_favourites);
    setConversations(v.conversations);
  }, []);
  const adopt = useCallback(
    async (t: string) => {
      const p = await request<Profile>("/api/profile", t);
      tokenRef.current = t;
      setToken(t);
      localStore.setItem("twiggy_token", t);
      sessionStore.removeItem("twiggy_token");
      setProfile(p);
      localStore.setItem("twiggy_preferences", JSON.stringify(profileData(p)));
      await refresh(t);
      return t;
    },
    [refresh],
  );
  useEffect(() => {
    let alive = true;
    const saved =
      localStore.getItem("twiggy_token") ||
      sessionStore.getItem("twiggy_token");
    const pref = localStore.getItem("twiggy_preferences");
    if (pref) {
      try {
        setProfile({ ...INITIAL, ...JSON.parse(pref) });
      } catch {
        localStore.removeItem("twiggy_preferences");
      }
    }
    if (localStore.getItem("twiggy_chat_language") === "hinglish")
      setChatLanguage("hinglish");
    const choice = localStore.getItem("twiggy_provider");
    if (["groq", "gemini", "openai"].includes(choice || ""))
      setProvider(choice as ProviderId);
    request<{ providers: Provider[]; default: ProviderId }>("/api/providers")
      .then((d) => {
        if (alive) {
          setProviders(d.providers);
          if (!choice) setProvider(d.default);
        }
      })
      .catch(() => {});
    if (saved)
      adopt(saved)
        .catch(() => {
          localStore.removeItem("twiggy_token");
          sessionStore.removeItem("twiggy_token");
          tokenRef.current = "";
          if (alive) setToken("");
        })
        .finally(() => {
          if (alive) setReady(true);
        });
    else setReady(true);
    return () => {
      alive = false;
      abortRef.current?.abort();
    };
  }, [adopt]);
  const ensureAuth = useCallback(async () => {
    if (tokenRef.current) return tokenRef.current;
    if (!authRef.current) {
      authRef.current = request<{ token: string }>("/api/auth/guest", "", {
        method: "POST",
        body: JSON.stringify(profileData(profileRef.current)),
      })
        .then((d) => adopt(d.token))
        .finally(() => {
          authRef.current = null;
        });
    }
    return authRef.current;
  }, [adopt]);
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      const p = catalogueParams(profile);
      if (filters.query) p.set("query", filters.query);
      if (filters.cuisine) p.set("cuisine", filters.cuisine);
      if (filters.rating) p.set("min_rating", "4");
      if (filters.budget) p.set("max_price", "300");
      if (filters.fast) p.set("max_eta", "30");
      try {
        const d = await request<{ restaurants: Restaurant[]; total: number }>(
          `/api/catalogue?${p}`,
          "",
          { signal: controller.signal },
        );
        setRestaurants(d.restaurants);
        setTotal(d.total);
      } catch (e) {
        if (!controller.signal.aborted)
          notify(
            "We couldn’t load restaurants. Please check your connection and try again.",
            "error",
          );
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [
    ready,
    profile,
    filters.query,
    filters.cuisine,
    filters.rating,
    filters.budget,
    filters.fast,
    notify,
  ]);
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    request<{ dishes: Dish[] }>(
      `/api/catalogue/picks?${catalogueParams(profile)}`,
      "",
      { signal: controller.signal },
    )
      .then((d) => setPicks(d.dishes))
      .catch(() => {});
    return () => controller.abort();
  }, [ready, profile]);
  const activeKey = orders
    .filter((o) => !["DELIVERED", "CANCELLED"].includes(o.status))
    .map((o) => o.order_id)
    .join(",");
  useEffect(() => {
    if (!token || !activeKey) return;
    const controllers = activeKey.split(",").map((id) => {
      const c = new AbortController();
      let terminal = false;
      async function listen() {
        let failures = 0;
        while (!c.signal.aborted && !terminal) {
          try {
            const response = await fetch(`${API}/api/orders/${id}/events`, {
              headers: { Authorization: `Bearer ${token}` },
              signal: c.signal,
            });
            await consumeSSE(response, (name, data) => {
              if (name === "order_status") {
                failures = 0;
                terminal = ["DELIVERED", "CANCELLED"].includes(
                  String(data.status),
                );
                setOrders((previous) =>
                  previous.map((o) =>
                    o.order_id === id ? (data as Order) : o,
                  ),
                );
              }
            });
          } catch (e) {
            if (c.signal.aborted) return;
            if (e instanceof ApiError && [401, 403, 404].includes(e.status)) {
              notify(
                "Live tracking is unavailable. Sign in again or refresh your orders.",
                "error",
              );
              return;
            }
            if (++failures === 1)
              notify("Reconnecting live order updates…", "error");
          }
          if (c.signal.aborted || terminal) return;
          await new Promise<void>((resolve) => {
            const finish = () => {
              clearTimeout(timer);
              c.signal.removeEventListener("abort", finish);
              resolve();
            };
            const timer = setTimeout(
              finish,
              Math.min(15000, 1000 * 2 ** Math.min(failures, 4)),
            );
            c.signal.addEventListener("abort", finish, { once: true });
          });
        }
      }
      void listen();
      return c;
    });
    return () => controllers.forEach((c) => c.abort());
  }, [token, activeKey, notify]);
  async function saveProfile(data: ProfileData) {
    const t = await ensureAuth();
    await request("/api/profile", t, {
      method: "PUT",
      body: JSON.stringify(data),
    });
    await adopt(t);
    setPreview(null);
    setApprovalRequired(false);
    if (selected) await openRestaurant(selected.restaurant, data);
    notify("Your preferences have been saved.");
  }
  async function changeCity(city: string) {
    const [lat, lng] = CITY_COORDS[city];
    const value = { ...profileData(profile), city, address: "", lat, lng };
    if (token) await saveProfile(value);
    else {
      setProfile({ ...profile, ...value });
      localStore.setItem("twiggy_preferences", JSON.stringify(value));
    }
  }
  async function openRestaurant(r: Restaurant, p = profileData(profile)) {
    setMenuLoading(true);
    try {
      const d = await request<{ dishes: Dish[] }>(
        `/api/catalogue/${r.id}/menu?${catalogueParams(p)}`,
      );
      setSelected({ restaurant: r, dishes: d.dishes });
    } catch (e) {
      notify((e as Error).message, "error");
    } finally {
      setMenuLoading(false);
    }
  }
  async function openPick(d: Dish) {
    let r = restaurants.find((r) => r.id === d.restaurant_id);
    if (!r) {
      const all = await request<{ restaurants: Restaurant[] }>(
        `/api/catalogue?${catalogueParams(profile)}`,
      );
      r = all.restaurants.find((r) => r.id === d.restaurant_id);
    }
    if (r) await openRestaurant(r);
  }
  async function editCart(dish_id: string, quantity = 1, operation = "add") {
    setCartBusy(true);
    try {
      const t = await ensureAuth();
      const c = await request<Cart>("/api/cart/items", t, {
        method: "POST",
        body: JSON.stringify({ dish_id, quantity, operation }),
      });
      setCart(c);
      setPreview(null);
      setApprovalRequired(false);
      if (operation === "add") notify("Added to your cart.");
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.code === "SINGLE_RESTAURANT")
        setSwitchDish(dish_id);
      else notify((e as Error).message, "error");
      return false;
    } finally {
      setCartBusy(false);
    }
  }
  async function switchRestaurant() {
    if (!switchDish) return;
    setCartBusy(true);
    try {
      const t = await ensureAuth();
      const c = await request<Cart>("/api/cart/switch", t, {
        method: "POST",
        body: JSON.stringify({ dish_id: switchDish, quantity: 1 }),
      });
      setCart(c);
      setPreview(null);
      setApprovalRequired(false);
      setSwitchDish(null);
      notify("Your new cart is ready.");
    } catch (e) {
      notify((e as Error).message, "error");
    } finally {
      setCartBusy(false);
    }
  }
  async function toggleFavourite(id: string) {
    try {
      const t = await ensureAuth();
      const saved = favourites.includes(id);
      await request(`/api/favourites/${id}`, t, {
        method: saved ? "DELETE" : "POST",
      });
      setFavourites((prev) =>
        saved ? prev.filter((x) => x !== id) : [...prev, id],
      );
      notify(
        saved
          ? "Removed from saved restaurants."
          : "Restaurant saved for later.",
      );
    } catch (e) {
      notify((e as Error).message, "error");
    }
  }
  async function checkout() {
    setCartBusy(true);
    try {
      const t = await ensureAuth();
      const data = await request<Preview & { conversation_id: string }>(
        `/api/checkout/preview${conversation ? `?conversation_id=${conversation}` : ""}`,
        t,
        { method: "POST" },
      );
      setPreview(data);
      setConversation(data.conversation_id);
      setApprovalRequired(false);
      return data;
    } catch (e) {
      notify((e as Error).message, "error");
      return null;
    } finally {
      setCartBusy(false);
    }
  }
  async function sendChat(text: string) {
    if (chatBusy || !text.trim()) return null;
    setChatBusy(true);
    const id = crypto.randomUUID();
    setMessages((prev) => [
      ...prev,
      { id: crypto.randomUUID(), role: "user", text, traces: [] },
      { id, role: "assistant", text: "", traces: [] },
    ]);
    let placed: Order | null = null;
    let highValue = false;
    const update = (fn: (m: Message) => Message) =>
      setMessages((prev) => prev.map((m) => (m.id === id ? fn(m) : m)));
    try {
      const t = await ensureAuth();
      const controller = new AbortController();
      abortRef.current = controller;
      await consumeSSE(
        await fetch(API + "/api/chat", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${t}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            message: text,
            language: chatLanguage,
            provider,
            conversation_id: conversation,
          }),
          signal: controller.signal,
        }),
        (event, data) => {
          if (event === "conversation") setConversation(data.conversation_id);
          if (event === "provider_fallback" || event === "provider_selected")
            update((m) => ({ ...m, providerNotice: String(data.message) }));
          if (event === "text")
            update((m) => ({ ...m, text: m.text + data.delta }));
          if (event === "tool_start")
            update((m) => ({
              ...m,
              traces: [
                ...m.traces,
                {
                  name: data.name,
                  arguments: data.arguments,
                  status: "running",
                },
              ],
            }));
          if (event === "tool_result") {
            if (
              ["add_to_cart", "view_cart"].includes(data.name) &&
              Array.isArray(data.result.items)
            ) {
              setCart(data.result as Cart);
            }
            if (data.name === "preview_order" && data.result.cart)
              setCart(data.result.cart as Cart);
            update((m) => {
              const traces = [...m.traces];
              const i = traces.findLastIndex(
                (t) => t.name === data.name && t.status === "running",
              );
              if (i >= 0)
                traces[i] = {
                  ...traces[i],
                  status: data.result.error ? "error" : "done",
                  result: data.result,
                };
              return { ...m, traces };
            });
            if (data.name === "place_order" && data.result.order_id) {
              placed = data.result as Order;
              setCart(EMPTY_CART);
              setPreview(null);
              setApprovalRequired(false);
            }
          }
          if (event === "preview") {
            setPreview(data as Preview);
            setApprovalRequired(false);
            update((m) => ({ ...m, preview: data as Preview }));
          }
          if (event === "approval_required") {
            highValue = true;
            setApprovalRequired(true);
          }
          if (event === "error") {
            const text = /not configured|API_KEY/.test(data.message)
              ? "Genie is unavailable with this provider right now. Choose another provider or explore the menus."
              : data.message;
            update((m) => ({ ...m, text: m.text || text }));
            notify(text, "error");
          }
        },
      );
      await refresh(t);
      return { order: placed as Order | null, highValue };
    } catch (e) {
      if ((e as Error).name !== "AbortError") {
        const text = "Genie couldn’t finish that request. Please try again.";
        notify(text, "error");
        update((m) => ({ ...m, text: m.text || text }));
      }
      return null;
    } finally {
      setChatBusy(false);
      abortRef.current = null;
    }
  }
  async function authenticate(
    mode: "login" | "signup",
    values: { email: string; password: string; name?: string },
  ) {
    const data = await request<{ token: string }>(
      `/api/auth/${mode}`,
      mode === "signup" ? token : "",
      {
        method: "POST",
        body: JSON.stringify({
          ...values,
          ...(mode === "signup" ? { profile: profileData(profile) } : {}),
        }),
      },
    );
    setMessages([]);
    setConversation(null);
    setPreview(null);
    await adopt(data.token);
    notify(
      mode === "signup"
        ? "Welcome to Twiggy! Your account is ready."
        : "Welcome back!",
    );
  }
  async function reorder(order: Order, replace = false) {
    const t = await ensureAuth();
    const c = await request<Cart>(`/api/orders/${order.order_id}/reorder`, t, {
      method: "POST",
      body: JSON.stringify({ replace_cart: replace }),
    });
    setCart(c);
    setPreview(null);
    setApprovalRequired(false);
    notify("Your meal is back in the cart. Review it before ordering.");
  }
  async function cancelOrder(id: string) {
    await request(`/api/orders/${id}/cancel`, token, { method: "POST" });
    await refresh();
    notify("Order cancelled. You haven’t been charged.");
  }
  async function loadConversation(id: string) {
    if (chatBusy) return;
    const d = await request<{
      messages: {
        role: "user" | "assistant";
        content: string;
        provider_notice?: string | null;
      }[];
      preview: Preview | null;
    }>(`/api/conversations/${id}`, token);
    setMessages(
      d.messages.map((m) => ({
        id: crypto.randomUUID(),
        role: m.role,
        text: m.content,
        providerNotice: m.provider_notice || undefined,
        traces: [],
      })),
    );
    setConversation(id);
    setPreview(d.preview);
  }
  function newConversation() {
    if (chatBusy) return;
    setMessages([]);
    setConversation(null);
    setPreview(null);
    setApprovalRequired(false);
  }
  function selectProvider(id: ProviderId) {
    setProvider(id);
    localStore.setItem("twiggy_provider", id);
  }
  function logout() {
    abortRef.current?.abort();
    tokenRef.current = "";
    setToken("");
    localStore.removeItem("twiggy_token");
    sessionStore.removeItem("twiggy_token");
    setProfile({
      ...INITIAL,
      city: profile.city,
      address: profile.address,
      lat: profile.lat,
      lng: profile.lng,
    });
    setCart(EMPTY_CART);
    setOrders([]);
    setFavourites([]);
    setMemory([]);
    setMessages([]);
    setConversation(null);
    setPreview(null);
    setConversations([]);
    notify("You’ve signed out.");
  }
  const sorted = [...restaurants].sort((a, b) =>
    filters.sort === "delivery"
      ? a.eta_minutes - b.eta_minutes
      : filters.sort === "price"
        ? a.min_price - b.min_price
        : filters.sort === "rating"
          ? b.rating - a.rating
          : 0,
  );
  return {
    switchDish,
    setSwitchDish,
    switchRestaurant,
    profile,
    token,
    ready,
    restaurants: sorted,
    total,
    loading,
    picks,
    filters,
    setFilters,
    cart,
    orders,
    favourites,
    selected,
    setSelected,
    menuLoading,
    cartBusy,
    preview,
    setPreview,
    conversation,
    messages,
    chatBusy,
    approvalRequired,
    provider,
    providers,
    conversations,
    memory,
    notice,
    setNotice,
    notify,
    refresh,
    saveProfile,
    changeCity,
    openRestaurant,
    openPick,
    editCart,
    toggleFavourite,
    checkout,
    sendChat,
    authenticate,
    reorder,
    cancelOrder,
    loadConversation,
    newConversation,
    selectProvider,
    chatLanguage,
    selectChatLanguage: (language: "en" | "hinglish") => {
      setChatLanguage(language);
      localStore.setItem("twiggy_chat_language", language);
    },
    logout,
    ensureAuth,
  };
}
export type Shop = ReturnType<typeof useShop>;
