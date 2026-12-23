"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import {
  Sparkles,
  ArrowUp,
  ArrowRight,
  Plus,
  Minus,
  ShoppingBag,
  MapPin,
  ChevronDown,
  Clock,
  Star,
  ShieldCheck,
  SlidersHorizontal,
  MessageSquare,
  UtensilsCrossed,
  History,
  Settings,
  ChevronRight,
  X,
  Check,
  LoaderCircle,
  Terminal,
  Leaf,
  LogOut,
  Search,
  Menu,
  Flame,
  Heart,
  RotateCcw,
} from "lucide-react";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const ALLERGENS = [
  "peanut",
  "tree_nut",
  "dairy",
  "egg",
  "gluten",
  "soy",
  "shellfish",
  "fish",
  "sesame",
];
const INITIAL = {
  name: "Food explorer",
  diet: "veg",
  allergens: [] as string[],
  city: "Bengaluru",
  budget: 500,
  address: "City centre (demo delivery address)",
  lat: 12.9716,
  lng: 77.5946,
  is_demo: true,
};
type Profile = typeof INITIAL;
type Dish = {
  id: string;
  restaurant_id: string;
  name: string;
  price: number;
  spice_level: number;
  veg_type: string;
  jain_friendly: boolean;
  allergens: string[];
  eta_minutes: number;
  eligible: boolean;
};
type Restaurant = {
  id: string;
  name: string;
  cuisine: string;
  rating: number;
  eta_minutes: number;
  min_price: number;
  distance_km: number;
  matching_dishes: number;
};
type Cart = {
  items: {
    dish_id: string;
    restaurant_name: string;
    name: string;
    quantity: number;
    unit_price: number;
    line_total: number;
    spice_level: number;
  }[];
  total: number;
  eta_minutes: number;
  version: number;
  over_budget: boolean;
  high_value: boolean;
};
type Order = {
  order_id: string;
  status: string;
  created_at: number;
  cart: Cart;
  history: { status: string; at: number }[];
};
type Preview = {
  confirmation_id: string;
  cart: Cart;
  expires_at: number;
  requires_high_value_approval?: boolean;
};
type Trace = {
  name: string;
  arguments?: unknown;
  result?: Record<string, unknown>;
  status: "running" | "done" | "error";
};
type Message = {
  role: "user" | "assistant";
  text: string;
  traces?: Trace[];
  preview?: Preview;
};
type Provider = {
  id: string;
  name: string;
  model: string;
  configured: boolean;
};
const rupees = (n: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(n);
const readable = (v: string) =>
  v
    .replaceAll("_", " ")
    .toLowerCase()
    .replace(/^./, (c) => c.toUpperCase());

async function request<T = any>(
  path: string,
  token: string,
  options: RequestInit = {},
): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });
  const data = await response.json();
  if (!response.ok)
    throw new Error(
      typeof data.detail === "string"
        ? data.detail
        : JSON.stringify(data.detail || data),
    );
  return data;
}
async function consumeSSE(
  response: Response,
  onEvent: (name: string, data: any) => void,
) {
  if (!response.ok) {
    let data;
    try {
      data = await response.json();
    } catch {
      data = { detail: "Request failed" };
    }
    throw new Error(data.detail || "Request failed");
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Streaming unavailable");
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    let index;
    while ((index = buffer.indexOf("\n\n")) !== -1) {
      const block = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);
      let event = "message";
      let data = "";
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        if (line.startsWith("data:")) data += line.slice(5).trim();
      }
      if (data) onEvent(event, JSON.parse(data));
    }
    if (done) break;
  }
}
function FoodArt({
  cuisine = "",
  index = 0,
  small = false,
}: {
  cuisine?: string;
  index?: number;
  small?: boolean;
}) {
  const type = /biryani|north|punjabi/i.test(cuisine)
    ? "rice"
    : /south/i.test(cuisine)
      ? "dosa"
      : /chinese/i.test(cuisine)
        ? "noodles"
        : /healthy/i.test(cuisine)
          ? "salad"
          : ["rice", "dosa", "salad", "noodles"][index % 4];
  return (
    <div
      className={`food-art ${type} ${small ? "small" : ""}`}
      aria-hidden="true"
    >
      <div className="food-shadow" />
      <div className="plate">
        <div className="meal">
          {Array.from({ length: type === "dosa" ? 3 : 12 }, (_, i) => (
            <i key={i} style={{ "--i": i } as React.CSSProperties} />
          ))}
          <b />
          <em />
        </div>
      </div>
      <span className="herb one" />
      <span className="herb two" />
    </div>
  );
}

export default function Home() {
  const [token, setToken] = useState("");
  const [ready, setReady] = useState(false);
  const [profile, setProfile] = useState<Profile>(INITIAL);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [provider, setProvider] = useState("groq");
  const [tab, setTab] = useState("genie");
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [cart, setCart] = useState<Cart | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [conversation, setConversation] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [category, setCategory] = useState("All");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<{
    restaurant: Restaurant;
    dishes: Dish[];
  } | null>(null);
  const [modal, setModal] = useState<"profile" | "auth" | null>(null);
  const [authMode, setAuthMode] = useState<"login" | "signup">("login");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [mobileNav, setMobileNav] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [memory, setMemory] = useState<any[]>([]);
  const [convos, setConvos] = useState<{ id: string; title: string }[]>([]);
  const [loadingMenu, setLoadingMenu] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const streamRef = useRef<AbortController | null>(null);
  const currentProvider = providers.find((p) => p.id === provider);
  const refresh = useCallback(async (t: string) => {
    if (!t) return;
    const results = await Promise.all([
      request("/api/cart", t),
      request("/api/orders", t),
      request("/api/memory", t),
      request("/api/conversations", t),
    ]);
    setCart(results[0]);
    setOrders(results[1].orders);
    setMemory(results[2].recent_safe_favourites);
    setConvos(results[3].conversations);
  }, []);
  const loadRestaurants = useCallback(
    async (t: string, q = "", cat = "All") => {
      if (!t) return;
      const params = new URLSearchParams({ limit: "12" });
      if (q) params.set("query", q);
      if (cat !== "All") params.set("cuisine", cat);
      setRestaurants(
        (await request(`/api/restaurants?${params}`, t)).restaurants,
      );
    },
    [],
  );
  const adopt = useCallback(
    async (t: string) => {
      const p = await request("/api/profile", t);
      sessionStorage.setItem("twiggy_token", t);
      setToken(t);
      setProfile(p);
      await Promise.all([refresh(t), loadRestaurants(t)]);
      return t;
    },
    [refresh, loadRestaurants],
  );
  useEffect(() => {
    const saved = sessionStorage.getItem("twiggy_token");
    const savedProvider = localStorage.getItem("twiggy_provider");
    if (savedProvider) setProvider(savedProvider);
    request("/api/providers", "")
      .then((d) => {
        setProviders(d.providers);
        if (!savedProvider) setProvider(d.default);
      })
      .catch(() =>
        setError(
          "Cannot connect to the API. Start the FastAPI server on port 8000.",
        ),
      );
    if (saved)
      adopt(saved)
        .catch(() => {
          sessionStorage.removeItem("twiggy_token");
          setToken("");
        })
        .finally(() => setReady(true));
    else setReady(true);
    return () => streamRef.current?.abort();
  }, [adopt]);
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, busy]);
  useEffect(() => {
    if (!token) return;
    const timer = setTimeout(() => {
      loadRestaurants(token, search, category).catch((e) =>
        setError(e.message),
      );
    }, 250);
    return () => clearTimeout(timer);
  }, [token, search, category, loadRestaurants]);
  const activeOrders = orders.filter(
    (o) => !["DELIVERED", "CANCELLED"].includes(o.status),
  );
  const activeKey = activeOrders.map((o) => o.order_id).join(",");
  useEffect(() => {
    if (!token || !activeKey) return;
    const controllers = activeKey.split(",").map((id) => {
      const controller = new AbortController();
      fetch(`${API}/api/orders/${id}/events`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: controller.signal,
      })
        .then((r) =>
          consumeSSE(r, (name, data) => {
            if (name === "order_status")
              setOrders((old) =>
                old.map((o) => (o.order_id === id ? data : o)),
              );
          }),
        )
        .catch((e) => {
          if (e.name !== "AbortError")
            setError(
              "Live tracking disconnected. Refresh orders to reconnect.",
            );
        });
      return controller;
    });
    return () => controllers.forEach((c) => c.abort());
  }, [token, activeKey]);
  async function ensureAuth() {
    if (token) return token;
    const data = await request("/api/eval/token", "", {
      method: "POST",
      body: JSON.stringify({
        diet: profile.diet,
        allergens: profile.allergens,
        city: profile.city,
        budget: profile.budget,
      }),
    });
    return adopt(data.token);
  }
  function updateAssistant(fn: (message: Message) => Message) {
    setMessages((old) => {
      const copy = [...old];
      copy[copy.length - 1] = fn(copy[copy.length - 1]);
      return copy;
    });
  }
  async function send(value = input) {
    if (!value.trim() || busy) return;
    setError("");
    setInput("");
    setTab("genie");
    setBusy(true);
    setMessages((old) => [
      ...old,
      { role: "user", text: value },
      { role: "assistant", text: "", traces: [] },
    ]);
    try {
      const t = await ensureAuth();
      const controller = new AbortController();
      streamRef.current = controller;
      await consumeSSE(
        await fetch(`${API}/api/chat`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${t}`,
          },
          body: JSON.stringify({
            message: value,
            conversation_id: conversation,
            provider,
          }),
          signal: controller.signal,
        }),
        (event, data) => {
          if (event === "conversation") setConversation(data.conversation_id);
          if (event === "text")
            updateAssistant((m) => ({ ...m, text: m.text + data.delta }));
          if (event === "tool_start")
            updateAssistant((m) => ({
              ...m,
              traces: [
                ...(m.traces || []),
                {
                  name: data.name,
                  arguments: data.arguments,
                  status: "running",
                },
              ],
            }));
          if (event === "tool_result") {
            updateAssistant((m) => {
              const traces = [...(m.traces || [])];
              const idx = traces.findLastIndex(
                (t) => t.name === data.name && t.status === "running",
              );
              if (idx >= 0)
                traces[idx] = {
                  ...traces[idx],
                  result: data.result,
                  status: data.result.error ? "error" : "done",
                };
              return { ...m, traces };
            });
            if (data.name === "place_order" && data.result.order_id)
              setPreview(null);
          }
          if (event === "preview") {
            setPreview(data);
            updateAssistant((m) => ({ ...m, preview: data }));
          }
          if (event === "error") {
            setError(data.message);
            updateAssistant((m) => ({ ...m, text: m.text || data.message }));
          }
        },
      );
      await refresh(t);
    } catch (e: any) {
      setError(e.message);
      updateAssistant((m) => ({
        ...m,
        text: m.text || "Something went wrong. Please try again.",
      }));
    } finally {
      setBusy(false);
      streamRef.current = null;
      inputRef.current?.focus();
    }
  }
  async function edit(dish_id: string, quantity = 1, operation = "add") {
    setError("");
    try {
      const t = await ensureAuth();
      setCart(
        await request("/api/cart/items", t, {
          method: "POST",
          body: JSON.stringify({ dish_id, quantity, operation }),
        }),
      );
      setPreview(null);
    } catch (e: any) {
      setError(e.message);
    }
  }
  async function openMenu(r: Restaurant) {
    setLoadingMenu(true);
    setError("");
    try {
      const t = await ensureAuth();
      const data = await request(`/api/restaurants/${r.id}/menu`, t);
      setSelected({ restaurant: r, dishes: data.dishes });
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoadingMenu(false);
    }
  }
  async function checkout() {
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      const t = await ensureAuth();
      const data = await request(
        `/api/checkout/preview${conversation ? `?conversation_id=${conversation}` : ""}`,
        t,
        { method: "POST" },
      );
      setPreview(data);
      setConversation(data.conversation_id);
      setMessages((old) => [
        ...old,
        {
          role: "assistant",
          text: `Your cart is ready: ${rupees(data.cart.total)}. ${data.cart.over_budget ? "This exceeds your default budget. " : ""}Review the items and reply “yes” to confirm.`,
          preview: data,
        },
      ]);
      setTab("genie");
      setSelected(null);
      setCartOpen(false);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function changeCity(city: string) {
    try {
      const t = await ensureAuth();
      await request("/api/profile", t, {
        method: "PUT",
        body: JSON.stringify({
          diet: profile.diet,
          allergens: profile.allergens,
          city,
          budget: profile.budget,
          address: "City centre (demo delivery address)",
        }),
      });
      await adopt(t);
      setPreview(null);
    } catch (e: any) {
      setError(e.message);
    }
  }
  async function loadConversation(id: string) {
    try {
      const data = await request(`/api/conversations/${id}`, token);
      setConversation(id);
      setMessages(
        data.messages.map((m: any) => ({ role: m.role, text: m.content })),
      );
      setPreview(data.preview);
      setTab("genie");
    } catch (e: any) {
      setError(e.message);
    }
  }
  function newChat() {
    if (busy) return;
    setMessages([]);
    setConversation(null);
    setPreview(null);
    setTab("genie");
    setMobileNav(false);
  }
  function logout() {
    streamRef.current?.abort();
    sessionStorage.removeItem("twiggy_token");
    setToken("");
    setProfile(INITIAL);
    setCart(null);
    setOrders([]);
    setRestaurants([]);
    setMessages([]);
    setConversation(null);
    setPreview(null);
    setConvos([]);
    setMemory([]);
  }
  const categories = [
    "All",
    "South Indian",
    "Biryani",
    "North Indian",
    "Chinese",
    "Healthy",
    "Street Food",
  ];

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileNav ? "mobile-open" : ""}`}>
        <a className="brand" href="/" aria-label="Twiggy Genie home">
          <span className="brand-symbol">
            <Sparkles size={24} />
          </span>
          <span>
            twiggy<span className="brand-sub">genie</span>
          </span>
          <span className="beta">BETA</span>
        </a>
        <button className="new-chat" onClick={newChat}>
          <Plus size={17} /> New conversation <span>⌘ K</span>
        </button>
        <div className="nav-label">YOUR SPACE</div>
        <nav>
          {[
            { id: "genie", icon: Sparkles, label: "Ask Genie" },
            { id: "discover", icon: UtensilsCrossed, label: "Discover food" },
            { id: "orders", icon: ShoppingBag, label: "Your orders" },
          ].map((n) => (
            <button
              key={n.id}
              className={tab === n.id ? "active" : ""}
              onClick={() => {
                setTab(n.id);
                setMobileNav(false);
                if (n.id === "discover")
                  ensureAuth().catch((e) => setError(e.message));
              }}
            >
              <n.icon size={18} />
              {n.label}
              {n.id === "genie" && <span className="nav-dot" />}
              {n.id === "orders" && activeOrders.length > 0 && (
                <b className="count">{activeOrders.length}</b>
              )}
            </button>
          ))}
        </nav>
        <div className="nav-label recent-label">
          RECENT CONVERSATIONS <History size={13} />
        </div>
        <div className="recent-list">
          {convos.length ? (
            convos.slice(0, 6).map((c) => (
              <button onClick={() => loadConversation(c.id)} key={c.id}>
                <MessageSquare size={14} />
                <span>{c.title}</span>
              </button>
            ))
          ) : (
            <p>Your next great meal starts here.</p>
          )}
        </div>
        <div className="sidebar-bottom">
          <div className="safety-card">
            <div className="safety-icon">
              <ShieldCheck size={19} />
            </div>
            <strong>Your preferences. Always.</strong>
            <p>Every recommendation respects your diet and allergies.</p>
            <button onClick={() => setModal("profile")}>
              Manage preferences <ArrowRight size={14} />
            </button>
          </div>
          <button
            className="account"
            onClick={() =>
              setModal(token && !profile.is_demo ? "profile" : "auth")
            }
          >
            <span className="avatar">{profile.name.charAt(0)}</span>
            <span>
              <strong>{profile.name}</strong>
              <small>
                {!token
                  ? "Sign in or try a demo"
                  : profile.is_demo
                    ? "Demo profile · Sign in"
                    : "Your personal food companion"}
              </small>
            </span>
            <Settings size={16} />
          </button>
        </div>
      </aside>
      <div className="workspace">
        <header className="topbar">
          <div className="location">
            <button
              className="mobile-menu icon-button"
              aria-label="Open navigation"
              onClick={() => setMobileNav(!mobileNav)}
            >
              <Menu size={20} />
            </button>
            <MapPin size={17} />
            <span>
              <small>DELIVERING TO</small>
              <select
                aria-label="Delivery city"
                value={profile.city}
                onChange={(e) => changeCity(e.target.value)}
              >
                {CITIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </span>
            <ChevronDown size={13} />
          </div>
          <div className="topbar-right">
            <span className="mcp-badge">
              <span /> Powered by MCP
            </span>
            <button
              className="preferences-button"
              onClick={() => setModal("profile")}
            >
              <SlidersHorizontal size={15} />
              <span>Preferences</span>
            </button>
            <button
              className="mobile-cart icon-button"
              aria-label="Open cart"
              onClick={() => setCartOpen(!cartOpen)}
            >
              <ShoppingBag size={19} />
              <b>{cart?.items.length || 0}</b>
            </button>
          </div>
        </header>
        <div className="content-layout">
          <main className="main-content">
            {error && (
              <div className="error-banner" role="alert">
                <span>{error}</span>
                <button onClick={() => setError("")} aria-label="Dismiss error">
                  <X size={15} />
                </button>
              </div>
            )}
            {tab === "orders" ? (
              <section className="orders-view">
                <span className="eyebrow">FROM KITCHEN TO DOORSTEP</span>
                <h1>Your orders</h1>
                <p className="subtitle">
                  A little anticipation. A delicious arrival.
                </p>
                {orders.length ? (
                  orders.map((o) => (
                    <OrderCard
                      key={o.order_id}
                      order={o}
                      onCancel={async () => {
                        try {
                          await request(
                            `/api/orders/${o.order_id}/cancel`,
                            token,
                            { method: "POST" },
                          );
                          await refresh(token);
                        } catch (e: any) {
                          setError(e.message);
                        }
                      }}
                    />
                  ))
                ) : (
                  <div className="empty-state">
                    <ShoppingBag size={36} />
                    <h3>Your first meal is waiting to happen</h3>
                    <p>Ask Genie or explore restaurants to get started.</p>
                    <button
                      className="primary-button"
                      onClick={() => setTab("genie")}
                    >
                      Find my next meal <ArrowRight size={15} />
                    </button>
                  </div>
                )}
              </section>
            ) : (
              <>
                {tab === "genie" && messages.length === 0 ? (
                  <section className="welcome">
                    <div className="greeting-tag">
                      <span className="tiny-spark">
                        <Sparkles size={13} />
                      </span>{" "}
                      A LITTLE MAGIC FOR YOUR MEALTIME
                    </div>
                    <h1>
                      Good food.
                      <br /> <span>Just a conversation away.</span>
                    </h1>
                    <p>
                      Tell me what you’re craving. I’ll find your perfect meal,
                      <br className="desktop-break" /> keeping your taste,
                      budget, and preferences in mind.
                    </p>
                    <div className="prompt-grid">
                      {[
                        {
                          icon: Flame,
                          color: "orange",
                          title: "Something spicy?",
                          text: "Spicy vegetarian food under ₹300",
                          prompt:
                            "Find spicy vegetarian food under ₹300 that arrives in 30 minutes",
                        },
                        {
                          icon: Leaf,
                          color: "green",
                          title: "Keep it light",
                          text: "A healthy lunch, made for me",
                          prompt:
                            "Find a healthy lunch that fits my diet and default budget",
                        },
                        {
                          icon: Heart,
                          color: "pink",
                          title: "The comfort order",
                          text: "Find my new favourite biryani",
                          prompt: "Find a biryani that fits my diet and budget",
                        },
                      ].map((p) => (
                        <button
                          className="prompt-card"
                          key={p.title}
                          onClick={() => send(p.prompt)}
                        >
                          <span className={`prompt-icon ${p.color}`}>
                            <p.icon size={18} />
                          </span>
                          <strong>{p.title}</strong>
                          <span>{p.text}</span>
                          <ArrowUp className="prompt-arrow" size={15} />
                        </button>
                      ))}
                    </div>
                    <div className="profile-pills">
                      <span>
                        <ShieldCheck size={14} /> Made for you
                      </span>
                      <button onClick={() => setModal("profile")}>
                        <Leaf size={12} />
                        {readable(profile.diet)}
                      </button>
                      <button onClick={() => setModal("profile")}>
                        {profile.allergens.length
                          ? `${profile.allergens.length} allergen exclusions`
                          : "Add allergies"}{" "}
                        <Plus size={11} />
                      </button>
                      <button onClick={() => setModal("profile")}>
                        Under {rupees(profile.budget)}
                      </button>
                    </div>
                  </section>
                ) : tab === "genie" ? (
                  <section className="conversation" aria-live="polite">
                    {messages.map((m, i) => (
                      <div className={`message ${m.role}`} key={i}>
                        {m.role === "assistant" && (
                          <span className="assistant-avatar">
                            <Sparkles size={17} />
                          </span>
                        )}
                        <div className="message-body">
                          {m.role === "assistant" && (
                            <span className="message-author">
                              Genie <span>YOUR FOOD COMPANION</span>
                            </span>
                          )}
                          {m.traces && m.traces.length > 0 && (
                            <div className="tool-traces">
                              {m.traces.map((t, j) => (
                                <details key={j}>
                                  <summary>
                                    {t.status === "running" ? (
                                      <LoaderCircle
                                        size={13}
                                        className="spin"
                                      />
                                    ) : t.status === "error" ? (
                                      <X size={13} />
                                    ) : (
                                      <Check size={13} />
                                    )}
                                    <span>{readable(t.name)}</span>
                                    <span className="trace-status">
                                      {t.status === "running"
                                        ? "Working…"
                                        : t.status === "error"
                                          ? "Blocked"
                                          : "Complete"}
                                    </span>
                                    <ChevronRight size={12} />
                                  </summary>
                                  <pre>
                                    {JSON.stringify(
                                      { input: t.arguments, output: t.result },
                                      null,
                                      2,
                                    )}
                                  </pre>
                                </details>
                              ))}
                            </div>
                          )}
                          <div className="message-text">
                            {m.text ||
                              (busy && i === messages.length - 1 && (
                                <span className="typing">
                                  <i />
                                  <i />
                                  <i />
                                </span>
                              ))}
                          </div>
                          {m.preview && (
                            <div className="inline-preview">
                              <ShieldCheck size={17} />
                              <div>
                                <strong>
                                  Cart checked. Your approval comes next.
                                </strong>
                                <span>
                                  {m.preview.cart.items
                                    .map((l) => `${l.quantity} × ${l.name}`)
                                    .join(" · ")}
                                  <br />
                                  {rupees(m.preview.cart.total)} ·{" "}
                                  {m.preview.cart.eta_minutes} min · Preview
                                  expires in 5 min
                                </span>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                    <div ref={endRef} />
                  </section>
                ) : (
                  <section className="discover-heading">
                    <span className="eyebrow">FIND YOUR NEXT FAVOURITE</span>
                    <h1>Good things nearby.</h1>
                    <p className="subtitle">
                      Restaurants and dishes that fit your preferences.
                    </p>
                    <div className="search-box">
                      <Search size={17} />
                      <input
                        placeholder="Search dishes, restaurants, cuisines…"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        aria-label="Search restaurants"
                      />
                    </div>
                  </section>
                )}
                {(tab === "discover" || messages.length === 0) && (
                  <section className="restaurant-section">
                    <div className="section-heading">
                      <div>
                        <h2>
                          {tab === "discover"
                            ? "Explore restaurants"
                            : "A few delicious possibilities"}{" "}
                          <span>CURATED FOR YOU</span>
                        </h2>
                        <p>
                          {token
                            ? `Open kitchens in ${profile.city}, with options for your diet.`
                            : "Start a demo to explore 120 restaurants across 6 cities."}
                        </p>
                      </div>
                      {!token ? (
                        <button
                          onClick={() =>
                            ensureAuth().catch((e) => setError(e.message))
                          }
                          className="text-button"
                        >
                          Explore demo <ArrowRight size={14} />
                        </button>
                      ) : (
                        <button
                          className="text-button"
                          onClick={() => setTab("discover")}
                        >
                          View all <ArrowRight size={14} />
                        </button>
                      )}
                    </div>
                    <div className="category-tabs">
                      {categories.map((c) => (
                        <button
                          className={category === c ? "selected" : ""}
                          key={c}
                          onClick={() => {
                            setCategory(c);
                            if (!token)
                              ensureAuth().catch((e) => setError(e.message));
                          }}
                        >
                          {c}
                        </button>
                      ))}
                    </div>
                    <div className="restaurant-grid">
                      {restaurants.length ? (
                        restaurants
                          .slice(0, tab === "discover" ? 12 : 3)
                          .map((r, i) => (
                            <button
                              className="restaurant-card"
                              key={r.id}
                              onClick={() => openMenu(r)}
                            >
                              <div
                                className={`restaurant-image scene-${i % 4}`}
                              >
                                <FoodArt cuisine={r.cuisine} index={i} />
                                <span className="food-label">
                                  <Leaf size={11} /> Options for you
                                </span>
                                <span className="rating">
                                  <Star size={11} fill="currentColor" />
                                  {r.rating}
                                </span>
                              </div>
                              <div className="restaurant-info">
                                <h3>{r.name}</h3>
                                <p>
                                  {r.cuisine} <span>·</span> {r.distance_km} km
                                  away
                                </p>
                                <div>
                                  <span>
                                    <Clock size={12} />
                                    {r.eta_minutes} min
                                  </span>
                                  <span>From {rupees(r.min_price)}</span>
                                </div>
                              </div>
                            </button>
                          ))
                      ) : (
                        <div className="browse-empty">
                          {!ready ? (
                            <LoaderCircle className="spin" size={22} />
                          ) : token ? (
                            <>
                              <Search size={25} />
                              <p>
                                No matching restaurants. Try another cuisine or
                                search.
                              </p>
                            </>
                          ) : (
                            <>
                              <UtensilsCrossed size={28} />
                              <p>Real menus. Thoughtful recommendations.</p>
                              <button
                                className="primary-button"
                                onClick={() =>
                                  ensureAuth().catch((e) => setError(e.message))
                                }
                              >
                                Explore the demo <ArrowRight size={15} />
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  </section>
                )}
                {memory.length > 0 && messages.length === 0 && (
                  <button
                    className="usual-card"
                    onClick={() =>
                      send(
                        `Show me my usual ${memory[0].dish} from ${memory[0].restaurant}; check it still fits my profile before adding it`,
                      )
                    }
                  >
                    <RotateCcw size={18} />
                    <span>
                      <strong>Your usual, perhaps?</strong>
                      <small>
                        {memory[0].dish} from {memory[0].restaurant}
                      </small>
                    </span>
                    <ArrowRight size={17} />
                  </button>
                )}
                {tab === "genie" && (
                  <div className="composer-wrapper">
                    <form
                      className="composer"
                      onSubmit={(e) => {
                        e.preventDefault();
                        send();
                      }}
                    >
                      <div className="composer-input">
                        <Sparkles size={20} />
                        <textarea
                          ref={inputRef}
                          rows={1}
                          placeholder="What sounds good today?"
                          value={input}
                          onChange={(e) => setInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.shiftKey) {
                              e.preventDefault();
                              send();
                            }
                          }}
                          aria-label="Message Genie"
                          disabled={busy}
                        />
                        <button
                          className="send-button"
                          type="submit"
                          disabled={busy || !input.trim()}
                          aria-label="Send message"
                        >
                          {busy ? (
                            <LoaderCircle className="spin" size={18} />
                          ) : (
                            <ArrowUp size={19} />
                          )}
                        </button>
                      </div>
                      <div className="composer-bottom">
                        <span>
                          <ShieldCheck size={12} /> Your preferences are always
                          on
                        </span>
                        <div className="provider-picker">
                          <span
                            className={`provider-dot ${currentProvider?.configured ? "configured" : ""}`}
                          />
                          <select
                            aria-label="AI provider"
                            value={provider}
                            onChange={(e) => {
                              setProvider(e.target.value);
                              localStorage.setItem(
                                "twiggy_provider",
                                e.target.value,
                              );
                            }}
                          >
                            {(providers.length
                              ? providers
                              : [
                                  { id: "groq", name: "Groq" },
                                  { id: "gemini", name: "Gemini" },
                                  { id: "openai", name: "OpenAI / GPT" },
                                ]
                            ).map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                                {"configured" in p && !p.configured
                                  ? " · key needed"
                                  : ""}
                              </option>
                            ))}
                          </select>
                          <ChevronDown size={11} />
                        </div>
                      </div>
                    </form>
                    <p className="composer-note">
                      A little AI, a lot of good taste. You always confirm
                      before we order.
                    </p>
                  </div>
                )}
              </>
            )}
          </main>
          <aside className={`cart-panel ${cartOpen ? "cart-mobile-open" : ""}`}>
            <div className="cart-heading">
              <div>
                <ShoppingBag size={18} />
                <h2>Your cart</h2>
              </div>
              <span>{cart?.items.length || 0} items</span>
              <button
                className="mobile-cart-close icon-button"
                onClick={() => setCartOpen(false)}
                aria-label="Close cart"
              >
                <X size={18} />
              </button>
            </div>
            {cart && cart.items.length > 0 ? (
              <>
                <div className="cart-restaurant">
                  <UtensilsCrossed size={14} />
                  {cart.items[0].restaurant_name}
                </div>
                <div className="cart-items">
                  {cart.items.map((item) => (
                    <div className="cart-item" key={item.dish_id}>
                      <span className="veg-mark" />
                      <div>
                        <strong>{item.name}</strong>
                        <small>{rupees(item.unit_price)} each</small>
                        <div className="quantity-control">
                          <button
                            aria-label={`Remove one ${item.name}`}
                            disabled={busy}
                            onClick={() =>
                              edit(item.dish_id, item.quantity - 1, "set")
                            }
                          >
                            <Minus size={12} />
                          </button>
                          <span>{item.quantity}</span>
                          <button
                            aria-label={`Add one ${item.name}`}
                            disabled={busy}
                            onClick={() =>
                              edit(item.dish_id, item.quantity + 1, "set")
                            }
                          >
                            <Plus size={12} />
                          </button>
                        </div>
                      </div>
                      <b>{rupees(item.line_total)}</b>
                    </div>
                  ))}
                </div>
                <div className="cart-totals">
                  <span>
                    Subtotal <b>{rupees(cart.total)}</b>
                  </span>
                  <span>
                    Delivery <b className="free">On us</b>
                  </span>
                  <div>
                    Total <strong>{rupees(cart.total)}</strong>
                  </div>
                  <p>
                    <Clock size={13} /> Estimated delivery · {cart.eta_minutes}{" "}
                    min
                  </p>
                </div>
                {cart.over_budget && (
                  <div className="budget-note">
                    Above your {rupees(profile.budget)} default budget. We’ll
                    ask for your approval.
                  </div>
                )}
                {preview ? (
                  <div className="confirmation-actions">
                    <div>
                      <ShieldCheck size={15} /> Preview ready ·{" "}
                      {new Date(preview.expires_at * 1000).toLocaleTimeString(
                        [],
                        { hour: "2-digit", minute: "2-digit" },
                      )}
                    </div>
                    <button
                      className="primary-button"
                      disabled={busy}
                      onClick={() => send("yes")}
                    >
                      Yes, confirm order <ArrowRight size={15} />
                    </button>
                    <button
                      className="text-button"
                      onClick={() => {
                        setPreview(null);
                        inputRef.current?.focus();
                      }}
                    >
                      Keep editing
                    </button>
                  </div>
                ) : (
                  <button
                    className="primary-button checkout-button"
                    onClick={checkout}
                    disabled={busy}
                  >
                    Review your order <ArrowRight size={15} />
                  </button>
                )}
              </>
            ) : (
              <div className="empty-cart">
                <div className="bag-illustration">
                  <ShoppingBag size={38} strokeWidth={1.2} />
                  <span>
                    <Sparkles size={15} />
                  </span>
                </div>
                <h3>A good meal starts here</h3>
                <p>
                  Chat with Genie or explore a menu.
                  <br />
                  Your picks will appear right here.
                </p>
                <div className="empty-cart-dots">
                  <i />
                  <i />
                  <i />
                </div>
              </div>
            )}
            <div className="cart-assurance">
              <ShieldCheck size={17} />
              <div>
                <strong>Thoughtfully checked</strong>
                <p>
                  Diet and allergen checks happen
                  <br />
                  before anything enters your cart.
                </p>
              </div>
            </div>
            {activeOrders.length > 0 && (
              <div className="live-order">
                <span className="eyebrow">
                  <span className="live-dot" /> LIVE ORDER
                </span>
                <h3>{readable(activeOrders[0].status)}</h3>
                <p>{activeOrders[0].cart.items[0]?.restaurant_name}</p>
                <div className="progress-track">
                  {[
                    "PLACED",
                    "ACCEPTED",
                    "PREPARING",
                    "OUT_FOR_DELIVERY",
                    "DELIVERED",
                  ].map((s, i) => (
                    <span
                      key={s}
                      className={
                        i <=
                        [
                          "PLACED",
                          "ACCEPTED",
                          "PREPARING",
                          "OUT_FOR_DELIVERY",
                          "DELIVERED",
                        ].indexOf(activeOrders[0].status)
                          ? "filled"
                          : ""
                      }
                    />
                  ))}
                </div>
                <button
                  className="text-button"
                  onClick={() => setTab("orders")}
                >
                  Track your order <ArrowRight size={13} />
                </button>
              </div>
            )}
            <div className="cart-footer">
              <span className="mini-brand">
                <Sparkles size={13} /> twiggy genie
              </span>
              <p>Good food. Zero overthinking.</p>
            </div>
          </aside>
        </div>
      </div>
      {loadingMenu && (
        <div className="loading-toast">
          <LoaderCircle className="spin" size={17} /> Opening the menu…
        </div>
      )}
      {selected && (
        <div className="modal-overlay" onClick={() => setSelected(null)}>
          <section
            className="modal menu-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              className="modal-close icon-button"
              onClick={() => setSelected(null)}
              aria-label="Close menu"
            >
              <X size={20} />
            </button>
            <span className="eyebrow">
              {selected.restaurant.cuisine} · {selected.restaurant.eta_minutes}{" "}
              MIN
            </span>
            <h2>{selected.restaurant.name}</h2>
            <p className="subtitle">
              <ShieldCheck size={14} /> Showing dishes that fit your diet and
              allergen preferences.
            </p>
            <div className="menu-list">
              {selected.dishes.map((d, i) => (
                <div className="menu-item" key={d.id}>
                  <FoodArt
                    cuisine={selected.restaurant.cuisine}
                    index={i}
                    small
                  />
                  <div className="menu-item-info">
                    <div>
                      <span
                        className={`veg-mark ${d.veg_type === "nonveg" ? "nonveg" : ""}`}
                      />
                      <h3>{d.name}</h3>
                    </div>
                    <p>
                      {rupees(d.price)} <span>·</span> {d.eta_minutes} min{" "}
                      <span>·</span> Spice {d.spice_level}/5
                    </p>
                    <small>
                      {d.jain_friendly ? "Jain-friendly · " : ""}
                      {d.allergens.length
                        ? `Contains: ${d.allergens.map(readable).join(", ")}`
                        : "No listed allergens"}
                    </small>
                  </div>
                  <button
                    className="add-button"
                    disabled={busy}
                    onClick={() => edit(d.id)}
                  >
                    Add <Plus size={13} />
                  </button>
                </div>
              ))}
            </div>
            {cart && cart.items.length > 0 && (
              <button
                className="primary-button menu-checkout"
                onClick={() => {
                  setSelected(null);
                  setCartOpen(true);
                }}
              >
                View cart · {rupees(cart.total)}
                <ShoppingBag size={16} />
              </button>
            )}
          </section>
        </div>
      )}
      {modal === "profile" && (
        <ProfileModal
          profile={profile}
          onClose={() => setModal(null)}
          onSave={async (value) => {
            const t = await ensureAuth();
            await request("/api/profile", t, {
              method: "PUT",
              body: JSON.stringify(value),
            });
            await adopt(t);
            setPreview(null);
            setModal(null);
          }}
          onLogout={
            token
              ? () => {
                  logout();
                  setModal(null);
                }
              : undefined
          }
        />
      )}
      {modal === "auth" && (
        <AuthModal
          mode={authMode}
          setMode={setAuthMode}
          onClose={() => setModal(null)}
          onSuccess={async (t) => {
            setConversation(null);
            setMessages([]);
            setPreview(null);
            await adopt(t);
            setModal(null);
          }}
          onDemo={async () => {
            await ensureAuth();
            setModal(null);
          }}
        />
      )}
    </div>
  );
}

function ProfileModal({
  profile,
  onClose,
  onSave,
  onLogout,
}: {
  profile: Profile;
  onClose: () => void;
  onSave: (p: any) => Promise<void>;
  onLogout?: () => void;
}) {
  const [form, setForm] = useState({ ...profile });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  return (
    <div className="modal-overlay" onClick={onClose}>
      <section
        className="modal profile-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          className="modal-close icon-button"
          onClick={onClose}
          aria-label="Close preferences"
        >
          <X size={20} />
        </button>
        <span className="eyebrow">A MEAL THAT’S YOU</span>
        <h2>Your food preferences</h2>
        <p className="subtitle">
          Saved to your profile. Checked with every order.
        </p>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setSaving(true);
            try {
              await onSave({
                diet: form.diet,
                allergens: form.allergens,
                city: form.city,
                budget: Number(form.budget),
                address: form.address,
                ...(form.city === profile.city
                  ? { lat: Number(form.lat), lng: Number(form.lng) }
                  : {}),
              });
            } catch (e: any) {
              setError(e.message);
            } finally {
              setSaving(false);
            }
          }}
        >
          <label>
            Diet
            <select
              aria-label="Diet"
              value={form.diet}
              onChange={(e) => setForm({ ...form, diet: e.target.value })}
            >
              {["veg", "jain", "eggetarian", "nonveg"].map((d) => (
                <option key={d} value={d}>
                  {readable(d)}
                </option>
              ))}
            </select>
          </label>
          <label>Allergens to avoid</label>
          <div className="allergen-grid">
            {ALLERGENS.map((a) => (
              <button
                type="button"
                key={a}
                className={form.allergens.includes(a) ? "checked" : ""}
                onClick={() =>
                  setForm({
                    ...form,
                    allergens: form.allergens.includes(a)
                      ? form.allergens.filter((x) => x !== a)
                      : [...form.allergens, a],
                  })
                }
              >
                {form.allergens.includes(a) && <Check size={12} />}{" "}
                {readable(a)}
              </button>
            ))}
          </div>
          <div className="form-row">
            <label>
              City
              <select
                value={form.city}
                onChange={(e) => setForm({ ...form, city: e.target.value })}
              >
                {CITIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            <label>
              Default budget (₹)
              <input
                type="number"
                min="1"
                max="100000"
                value={form.budget}
                onChange={(e) =>
                  setForm({ ...form, budget: Number(e.target.value) })
                }
                required
              />
            </label>
          </div>
          <label>
            Delivery address
            <input
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              required
              maxLength={500}
            />
          </label>
          <div className="form-row">
            <label>
              Latitude
              <input
                type="number"
                step="any"
                min="-90"
                max="90"
                value={form.lat}
                onChange={(e) =>
                  setForm({ ...form, lat: Number(e.target.value) })
                }
              />
            </label>
            <label>
              Longitude
              <input
                type="number"
                step="any"
                min="-180"
                max="180"
                value={form.lng}
                onChange={(e) =>
                  setForm({ ...form, lng: Number(e.target.value) })
                }
              />
            </label>
          </div>
          <p className="form-hint">
            Demo addresses use the city centre. Add exact coordinates for a more
            accurate ETA.
          </p>
          {error && <p className="form-error">{error}</p>}
          <button className="primary-button" disabled={saving}>
            {saving ? (
              <LoaderCircle className="spin" size={16} />
            ) : (
              <Check size={16} />
            )}{" "}
            Save preferences
          </button>
        </form>
        {onLogout && (
          <button className="logout-button" onClick={onLogout}>
            <LogOut size={15} /> Sign out
          </button>
        )}
      </section>
    </div>
  );
}
function AuthModal({
  mode,
  setMode,
  onClose,
  onSuccess,
  onDemo,
}: {
  mode: "login" | "signup";
  setMode: (m: "login" | "signup") => void;
  onClose: () => void;
  onSuccess: (t: string) => Promise<void>;
  onDemo: () => Promise<void>;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div className="modal-overlay" onClick={onClose}>
      <section
        className="modal auth-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          className="modal-close icon-button"
          onClick={onClose}
          aria-label="Close login"
        >
          <X size={20} />
        </button>
        <span className="brand-symbol">
          <Sparkles size={24} />
        </span>
        <h2>
          {mode === "login"
            ? "Your next favourite awaits."
            : "Good food starts with you."}
        </h2>
        <p className="subtitle">
          {mode === "login"
            ? "Sign in to your personal food companion."
            : "Create an account to save your preferences and orders."}
        </p>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError("");
            try {
              const d = await request(`/api/auth/${mode}`, "", {
                method: "POST",
                body: JSON.stringify({
                  email,
                  password,
                  ...(mode === "signup"
                    ? {
                        name,
                        profile: {
                          diet: "veg",
                          allergens: [],
                          city: "Bengaluru",
                          budget: 500,
                        },
                      }
                    : {}),
                }),
              });
              await onSuccess(d.token);
            } catch (e: any) {
              setError(e.message);
            } finally {
              setBusy(false);
            }
          }}
        >
          {mode === "signup" && (
            <label>
              Your name
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={80}
                autoComplete="name"
              />
            </label>
          )}
          <label>
            Email
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
            />
          </label>
          <label>
            Password
            <input
              type="password"
              required
              minLength={mode === "signup" ? 10 : 1}
              maxLength={128}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={
                mode === "signup" ? "new-password" : "current-password"
              }
            />
          </label>
          {error && <p className="form-error">{error}</p>}
          <button className="primary-button" disabled={busy}>
            {busy ? <LoaderCircle className="spin" size={16} /> : null}
            {mode === "login" ? "Sign in" : "Create account"}
            <ArrowRight size={15} />
          </button>
        </form>
        <button
          className="auth-switch"
          onClick={() => setMode(mode === "login" ? "signup" : "login")}
        >
          {mode === "login"
            ? "New here? Create an account"
            : "Already have an account? Sign in"}
        </button>
        <div className="auth-divider">
          <span />
          OR
          <span />
        </div>
        <button
          className="demo-button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onDemo();
            } catch (e: any) {
              setError(e.message);
            } finally {
              setBusy(false);
            }
          }}
        >
          Explore with a demo profile <Sparkles size={15} />
        </button>
      </section>
    </div>
  );
}
function OrderCard({
  order: o,
  onCancel,
}: {
  order: Order;
  onCancel: () => void;
}) {
  return (
    <article className="order-card">
      <div className="order-card-heading">
        <span>
          <ShoppingBag size={18} />
          <strong>Order #{o.order_id.slice(0, 8)}</strong>
        </span>
        <b className={`status-badge ${o.status.toLowerCase()}`}>
          {readable(o.status)}
        </b>
      </div>
      <h3>{o.cart.items[0]?.restaurant_name}</h3>
      <p>{o.cart.items.map((i) => `${i.quantity} × ${i.name}`).join(" · ")}</p>
      <div className="order-card-footer">
        <span>
          {rupees(o.cart.total)} ·{" "}
          {new Date(o.created_at * 1000).toLocaleString()}
        </span>
        {["PLACED", "ACCEPTED"].includes(o.status) && (
          <button onClick={onCancel}>Cancel order</button>
        )}
      </div>
      <div className="order-history">
        {o.history.map((e, i) => (
          <span key={i}>
            <Check size={11} />
            {readable(e.status)}
          </span>
        ))}
      </div>
    </article>
  );
}
