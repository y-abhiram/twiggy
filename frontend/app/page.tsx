"use client";
import { useState, useRef, useEffect } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  MapPin,
  Search,
  Heart,
  ShoppingBag,
  UserRound,
  Sparkles,
  SlidersHorizontal,
  Clock,
  Star,
  Check,
  X,
  Leaf,
  LoaderCircle,
  UtensilsCrossed,
  ShieldCheck,
  Home as HomeIcon,
  RotateCcw,
  Users,
} from "lucide-react";
import { useShop } from "../lib/use-shop";
import type { Order, Restaurant } from "../lib/types";
import { STATUS } from "../lib/types";
import { money, ApiError } from "../lib/api";
import { CUISINES } from "../lib/food";
import {
  RestaurantCard,
  FoodImage,
  Rating,
  DietMark,
  Dialog,
  CloseButton,
} from "../components/ui";
import { RestaurantMenu } from "../components/restaurant-menu";
import { CartDrawer } from "../components/cart";
import { AccountDialog, AuthDialog } from "../components/account";
import { GenieDrawer } from "../components/genie";
import { OrdersPage, TrackingDialog } from "../components/orders";
import { Checkout } from "../components/checkout";
import { ContextPicks } from "../components/context-picks";
import { GroupOrdersDialog } from "../components/group-orders";

type View = "home" | "saved" | "orders" | "checkout";
export default function Home() {
  const shop = useShop();
  const [view, setView] = useState<View>("home"),
    [cartOpen, setCartOpen] = useState(false),
    [genieOpen, setGenieOpen] = useState(false),
    [authOpen, setAuthOpen] = useState(false),
    [accountOpen, setAccountOpen] = useState(false),
    [addressRequired, setAddressRequired] = useState(false),
    [trackingId, setTrackingId] = useState<string | null>(null),
    [reorderConfirm, setReorderConfirm] = useState<Order | null>(null),
    [info, setInfo] = useState<"help" | "photos" | null>(null),
    [searchOpen, setSearchOpen] = useState(false);
  const [groupOpen, setGroupOpen] = useState(false);
  const [groupRestaurant, setGroupRestaurant] = useState<Restaurant | null>(
    null,
  );
  const [groupInvite, setGroupInvite] = useState<string | null>(null);
  useEffect(() => {
    const invitation = new URLSearchParams(window.location.search).get("group");
    if (invitation) {
      setGroupInvite(invitation);
      setGroupOpen(true);
    }
  }, []);
  function openGroup(restaurant: Restaurant | null = null) {
    setGroupRestaurant(restaurant);
    shop.setSelected(null);
    setCartOpen(false);
    setGenieOpen(false);
    setGroupOpen(true);
  }
  function consumeInvite() {
    setGroupInvite(null);
    const url = new URL(window.location.href);
    url.searchParams.delete("group");
    window.history.replaceState(
      window.history.state,
      "",
      url.pathname + url.search + url.hash,
    );
  }
  const categories = useRef<HTMLDivElement>(null),
    grid = useRef<HTMLElement>(null),
    searchRef = useRef<HTMLInputElement>(null),
    continueCheckout = useRef(false);
  const [sources, setSources] = useState<
    { file: string; source: string; photographer?: string }[]
  >([]);
  useEffect(() => {
    if (info === "photos")
      fetch("/food/sources.json")
        .then((r) => r.json())
        .then(setSources)
        .catch(() => {});
  }, [info]);
  const count = shop.cart.items.reduce((n, i) => n + i.quantity, 0);
  const active = shop.orders.find(
    (o) => !["DELIVERED", "CANCELLED"].includes(o.status),
  );
  const tracking = shop.orders.find((o) => o.order_id === trackingId);
  const available =
    view === "saved"
      ? shop.restaurants.filter((r) => shop.favourites.includes(r.id))
      : shop.restaurants;
  function navigate(v: View) {
    setView(v);
    window.scrollTo({ top: 0, behavior: "smooth" });
    setSearchOpen(false);
  }
  function browse() {
    navigate("home");
    shop.setFilters((f) => ({ ...f, query: "", cuisine: "" }));
  }
  function explore() {
    setView("home");
    requestAnimationFrame(() =>
      grid.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );
  }
  function openGenie() {
    shop.setSelected(null);
    setCartOpen(false);
    setGenieOpen(true);
  }
  async function startCheckout() {
    setCartOpen(false);
    setGenieOpen(false);
    shop.setSelected(null);
    if (!shop.cart.items.length) {
      shop.notify("Add something to your cart first.", "error");
      return;
    }
    if (
      !shop.profile.address ||
      shop.profile.address.length < 8 ||
      /demo delivery|city centre/i.test(shop.profile.address)
    ) {
      continueCheckout.current = true;
      setAddressRequired(true);
      setAccountOpen(true);
      return;
    }
    const current = shop.preview;
    if (
      current &&
      current.cart.version === shop.cart.version &&
      current.expires_at * 1000 > Date.now()
    ) {
      navigate("checkout");
      return;
    }
    if (await shop.checkout()) navigate("checkout");
  }
  async function afterAddress() {
    if (continueCheckout.current) {
      continueCheckout.current = false;
      if (await shop.checkout()) navigate("checkout");
    }
  }
  async function reorder(order: Order, replace = false) {
    try {
      await shop.reorder(order, replace);
      setTrackingId(null);
      setReorderConfirm(null);
      setCartOpen(true);
    } catch (e) {
      if (e instanceof ApiError && e.code === "CART_NOT_EMPTY")
        setReorderConfirm(order);
      else shop.notify((e as Error).message, "error");
    }
  }
  function placed(order: Order) {
    setView("orders");
    setTrackingId(order.order_id);
    setGenieOpen(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  const pickList = shop.picks.filter(
    (d) =>
      (!shop.filters.budget || d.price <= 300) &&
      (!shop.filters.fast || d.eta_minutes <= 30) &&
      (!shop.filters.rating || d.rating >= 4),
  );
  return (
    <div className="app">
      <header className="site-header">
        <div className="nav-container">
          <button className="brand" aria-label="Twiggy home" onClick={browse}>
            <span className="brand-icon">
              <UtensilsCrossed size={22} />
            </span>
            twiggy<span className="brand-period">.</span>
          </button>
          <button
            className="delivery-location"
            onClick={() => {
              setAddressRequired(false);
              setAccountOpen(true);
            }}
          >
            <MapPin size={19} />
            <span>
              <strong>{shop.profile.city}</strong>
              <small>
                {shop.profile.address &&
                !/demo|city centre/i.test(shop.profile.address)
                  ? shop.profile.address
                  : "Set your delivery address"}
              </small>
            </span>
            <ChevronDown size={13} />
          </button>
          <nav className="desktop-nav" aria-label="Main navigation">
            <button
              className={view === "home" && searchOpen ? "active" : ""}
              onClick={() => {
                setSearchOpen(!searchOpen);
                if (view !== "home") setView("home");
                setTimeout(() => searchRef.current?.focus(), 100);
              }}
            >
              <Search size={19} /> Search
            </button>
            <button
              className={`genie-nav ${genieOpen ? "active" : ""}`}
              onClick={openGenie}
            >
              <Sparkles size={18} /> Ask Genie <span>NEW</span>
            </button>
            <button
              className={view === "saved" ? "active" : ""}
              onClick={() => navigate("saved")}
            >
              <Heart size={18} /> Saved
            </button>
            <button
              className={view === "orders" ? "active" : ""}
              onClick={() => {
                navigate("orders");
                shop.refresh().catch(() => {});
              }}
            >
              <ShoppingBag size={18} /> Orders
              {active && <i className="nav-status-dot" />}
            </button>
            <button
              onClick={() =>
                shop.token && !shop.profile.is_guest && !shop.profile.is_demo
                  ? setAccountOpen(true)
                  : setAuthOpen(true)
              }
            >
              <UserRound size={19} />
              <span>
                {shop.token && !shop.profile.is_guest && !shop.profile.is_demo
                  ? shop.profile.name.split(" ")[0]
                  : "Sign in"}
              </span>
            </button>
          </nav>
          <button
            className="group-nav"
            aria-label="Open group orders"
            onClick={() => openGroup()}
          >
            <Users size={18} />
            <span>Group order</span>
          </button>
          <button
            className={`nav-cart ${count ? "has-items" : ""}`}
            aria-label={`Open cart, ${count} items`}
            onClick={() => setCartOpen(true)}
          >
            <ShoppingBag size={19} />
            <span>Cart</span>
            {count > 0 && <b>{count}</b>}
          </button>
          <button
            className="mobile-account icon-btn"
            aria-label="Your account"
            onClick={() =>
              shop.token && !shop.profile.is_guest
                ? setAccountOpen(true)
                : setAuthOpen(true)
            }
          >
            <UserRound size={21} />
          </button>
        </div>
        {searchOpen && (
          <div className="header-search">
            <Search size={20} />
            <input
              ref={searchRef}
              aria-label="Search food and restaurants"
              placeholder="Search for a dish, restaurant or cuisine"
              value={shop.filters.query}
              onChange={(e) =>
                shop.setFilters((f) => ({ ...f, query: e.target.value }))
              }
            />
            <button
              className="icon-btn"
              aria-label="Close search"
              onClick={() => {
                setSearchOpen(false);
                shop.setFilters((f) => ({ ...f, query: "" }));
              }}
            >
              <X size={18} />
            </button>
          </div>
        )}
      </header>
      <main className="container">
        {view === "checkout" ? (
          <Checkout
            shop={shop}
            onBack={browse}
            onAddress={() => {
              setAddressRequired(true);
              setAccountOpen(true);
            }}
            onPlaced={placed}
          />
        ) : view === "orders" ? (
          <OrdersPage
            orders={shop.orders}
            onBrowse={browse}
            onTrack={(o) => setTrackingId(o.order_id)}
            onReorder={(o) => reorder(o)}
          />
        ) : (
          <>
            {view === "home" && (
              <div className="mobile-discovery-search">
                <Search size={18} />
                <input
                  type="search"
                  aria-label="Search dishes and restaurants"
                  placeholder="Search for a dish or restaurant"
                  value={shop.filters.query}
                  onChange={(e) =>
                    shop.setFilters((f) => ({ ...f, query: e.target.value }))
                  }
                />
                {shop.filters.query && (
                  <button
                    aria-label="Clear food search"
                    onClick={() =>
                      shop.setFilters((f) => ({ ...f, query: "" }))
                    }
                  >
                    <X size={16} />
                  </button>
                )}
              </div>
            )}
            {view === "home" && !shop.filters.query && (
              <>
                <section className="hero">
                  <div className="hero-copy">
                    <span className="hero-eyebrow">
                      <span /> GOOD FOOD. GOOD MOOD.
                    </span>
                    <h1>
                      Your cravings.
                      <br />
                      Our kind of
                      <br />
                      <em>happy ending.</em>
                    </h1>
                    <p>
                      From your first chai to your last sweet bite.
                      <br />
                      Find your favourites, right around the corner.
                    </p>
                    <div className="hero-actions">
                      <button className="primary-btn" onClick={explore}>
                        Find my next meal <ArrowUpRight size={18} />
                      </button>
                      <span>
                        <Clock size={14} /> Freshly made, delivered to you
                      </span>
                    </div>
                  </div>
                  <div className="hero-photography">
                    <FoodImage
                      src="/food/biryani.jpg"
                      name="Aromatic biryani"
                      priority
                    />
                    <div className="hero-photo-label">
                      <span className="hero-photo-dot" />
                      <div>
                        <strong>A little comfort. A lot of flavour.</strong>
                        <small>
                          Your next favourite is closer than you think.
                        </small>
                      </div>
                    </div>
                    <span className="hero-sticker">
                      <Sparkles size={17} />
                      <span>
                        Made for
                        <br />
                        <strong>your cravings</strong>
                      </span>
                    </span>
                  </div>
                </section>
                <section className="cuisine-section">
                  <div className="section-heading">
                    <div>
                      <span className="overline">FOLLOW YOUR CRAVINGS</span>
                      <h2>What sounds good today?</h2>
                    </div>
                    <div className="carousel-controls">
                      <button
                        aria-label="Previous cuisines"
                        onClick={() =>
                          categories.current?.scrollBy({
                            left: -400,
                            behavior: "smooth",
                          })
                        }
                      >
                        <ChevronLeft size={18} />
                      </button>
                      <button
                        aria-label="Next cuisines"
                        onClick={() =>
                          categories.current?.scrollBy({
                            left: 400,
                            behavior: "smooth",
                          })
                        }
                      >
                        <ChevronRight size={18} />
                      </button>
                    </div>
                  </div>
                  <div className="cuisine-carousel" ref={categories}>
                    {CUISINES.map((c) => (
                      <button
                        key={c.name}
                        className={`cuisine-tile ${shop.filters.cuisine === c.name ? "selected" : ""}`}
                        onClick={() => {
                          shop.setFilters((f) => ({
                            ...f,
                            cuisine: f.cuisine === c.name ? "" : c.name,
                          }));
                          explore();
                        }}
                      >
                        <span>
                          <FoodImage
                            src={`/food/${c.image}.jpg`}
                            name={c.name}
                          />
                        </span>
                        <strong>{c.name}</strong>
                        <small>{c.hint}</small>
                      </button>
                    ))}
                  </div>
                </section>
                <section className="genie-banner">
                  <div className="genie-banner-icon">
                    <Sparkles size={27} />
                  </div>
                  <div>
                    <span className="overline">MEET YOUR FOOD PERSON</span>
                    <h2>“Something spicy. Under ₹300. No peanuts.”</h2>
                    <p>
                      Tell Genie what you’re craving. We’ll take it from there.
                    </p>
                  </div>
                  <button className="dark-btn" onClick={openGenie}>
                    Let Genie find it <ArrowUpRight size={17} />
                  </button>
                  <span className="banner-decoration">✦</span>
                </section>
              </>
            )}
            {view === "saved" && (
              <div className="page-title">
                <span className="overline">GOOD TASTE IS WORTH SAVING</span>
                <h1>Your little black book.</h1>
                <p>
                  Restaurants you love, ready for your next craving in{" "}
                  {shop.profile.city}.
                </p>
              </div>
            )}
            {view === "home" && !searchOpen && (
              <>
                <button className="group-mobile" onClick={() => openGroup()}>
                  <Users size={18} />
                  <span>
                    Order with friends
                    <small>Share a link. Build one cart together.</small>
                  </span>
                  <ArrowRight size={16} />
                </button>
                <ContextPicks shop={shop} />
              </>
            )}
            <section className="restaurants-section" ref={grid}>
              <div className="section-heading restaurant-section-heading">
                <div>
                  {view === "home" && (
                    <span className="overline">GOOD FOOD, CLOSE TO YOU</span>
                  )}
                  <h2>
                    {view === "saved"
                      ? "Saved restaurants"
                      : shop.filters.query
                        ? `Results for “${shop.filters.query}”`
                        : `Restaurants in ${shop.profile.city}`}
                  </h2>
                  <p>
                    {view === "saved"
                      ? `${available.length} saved ${available.length === 1 ? "place" : "places"} in this city`
                      : `${shop.loading ? "Finding your next meal…" : `${shop.total} open ${shop.total === 1 ? "kitchen" : "kitchens"} to explore`}${shop.profile.diet !== "nonveg" ? " · Matched to your diet" : ""}`}
                  </p>
                </div>
                <button
                  className="preferences-link"
                  onClick={() => {
                    setAddressRequired(false);
                    setAccountOpen(true);
                  }}
                >
                  <SlidersHorizontal size={17} />
                  <span>Food preferences</span>
                  {shop.profile.allergens.length > 0 && <i />}
                </button>
              </div>
              <div className="filter-bar">
                <div className="filter-pills">
                  <button
                    className={shop.filters.rating ? "selected" : ""}
                    onClick={() =>
                      shop.setFilters((f) => ({ ...f, rating: !f.rating }))
                    }
                  >
                    <Star size={14} /> Rating 4.0+
                    {shop.filters.rating && <X size={12} />}
                  </button>
                  <button
                    className={shop.filters.fast ? "selected" : ""}
                    onClick={() =>
                      shop.setFilters((f) => ({ ...f, fast: !f.fast }))
                    }
                  >
                    <Clock size={14} /> Under 30 mins
                    {shop.filters.fast && <X size={12} />}
                  </button>
                  <button
                    className={shop.filters.budget ? "selected" : ""}
                    onClick={() =>
                      shop.setFilters((f) => ({ ...f, budget: !f.budget }))
                    }
                  >
                    ₹ Under 300{shop.filters.budget && <X size={12} />}
                  </button>
                  {shop.filters.cuisine && (
                    <button
                      className="selected"
                      onClick={() =>
                        shop.setFilters((f) => ({ ...f, cuisine: "" }))
                      }
                    >
                      {shop.filters.cuisine}
                      <X size={12} />
                    </button>
                  )}
                  <button
                    className="diet-filter"
                    onClick={() => {
                      setAddressRequired(false);
                      setAccountOpen(true);
                    }}
                  >
                    <Leaf size={14} />
                    {shop.profile.diet === "nonveg"
                      ? "Diet & allergies"
                      : shop.profile.diet === "veg"
                        ? "Vegetarian"
                        : shop.profile.diet === "jain"
                          ? "Jain"
                          : "Eggetarian"}
                    <ChevronDown size={12} />
                  </button>
                </div>
                <label className="sort-picker">
                  <SlidersHorizontal size={13} />
                  <span className="sr-only">Sort restaurants</span>
                  <select
                    aria-label="Sort restaurants"
                    value={shop.filters.sort}
                    onChange={(e) =>
                      shop.setFilters((f) => ({
                        ...f,
                        sort: e.target.value as typeof f.sort,
                      }))
                    }
                  >
                    <option value="recommended">Recommended</option>
                    <option value="rating">Top rated</option>
                    <option value="delivery">Fastest delivery</option>
                    <option value="price">Price: low to high</option>
                  </select>
                  <ChevronDown size={11} />
                </label>
              </div>
              {shop.loading ? (
                <div
                  className="restaurant-grid loading-grid"
                  aria-label="Loading restaurants"
                >
                  {Array.from({ length: 8 }, (_, i) => (
                    <div className="skeleton-card" key={i}>
                      <div />
                      <span />
                      <span />
                    </div>
                  ))}
                </div>
              ) : available.length ? (
                <div className="restaurant-grid">
                  {available.map((r) => (
                    <RestaurantCard
                      key={r.id}
                      restaurant={r}
                      saved={shop.favourites.includes(r.id)}
                      onSave={() => shop.toggleFavourite(r.id)}
                      onOpen={() => shop.openRestaurant(r)}
                    />
                  ))}
                </div>
              ) : (
                <div className="empty-state">
                  <div className="empty-cart-art">
                    {view === "saved" ? (
                      <Heart size={35} />
                    ) : (
                      <Search size={35} />
                    )}
                  </div>
                  <h3>
                    {view === "saved"
                      ? "A place for your favourites."
                      : "Nothing on this menu, yet."}
                  </h3>
                  <p>
                    {view === "saved"
                      ? "Tap the heart on a restaurant to save it here."
                      : "Try another cuisine, adjust your filters or ask Genie for help."}
                  </p>
                  <button
                    className="primary-btn"
                    onClick={() => {
                      if (view === "saved") browse();
                      else
                        shop.setFilters((f) => ({
                          ...f,
                          query: "",
                          cuisine: "",
                          fast: false,
                          budget: false,
                          rating: false,
                        }));
                    }}
                  >
                    {view === "saved" ? "Explore restaurants" : "Clear filters"}
                    <ArrowRight size={16} />
                  </button>
                </div>
              )}
            </section>
            {view === "home" &&
              pickList.length > 0 &&
              !shop.filters.query &&
              !shop.filters.cuisine && (
                <section className="picks-section">
                  <div className="section-heading">
                    <div>
                      <span className="overline">
                        A FEW THINGS WE THINK YOU’LL LOVE
                      </span>
                      <h2>Big flavours. Little decisions.</h2>
                      <p>Highly rated dishes from kitchens near you.</p>
                    </div>
                    <button className="text-btn" onClick={openGenie}>
                      Find my perfect pick <Sparkles size={15} />
                    </button>
                  </div>
                  <div className="picks-grid">
                    {pickList.slice(0, 4).map((d) => (
                      <article className="pick-card" key={d.id}>
                        <button
                          className="pick-image"
                          onClick={() => shop.openPick(d)}
                          aria-label={`See ${d.name}`}
                        >
                          <FoodImage name={d.name} />
                          <Rating value={d.rating} />
                        </button>
                        <div className="pick-content">
                          <div>
                            <DietMark type={d.veg_type} />
                            <h3>{d.name}</h3>
                          </div>
                          <button
                            className="pick-restaurant"
                            onClick={() => shop.openPick(d)}
                          >
                            {d.restaurant_name} <ArrowUpRight size={11} />
                          </button>
                          <div className="pick-bottom">
                            <strong>{money(d.price)}</strong>
                            <button
                              className="add-btn"
                              disabled={shop.cartBusy || shop.chatBusy}
                              onClick={() => shop.editCart(d.id)}
                            >
                              Add <span>+</span>
                            </button>
                          </div>
                        </div>
                      </article>
                    ))}
                  </div>
                </section>
              )}
            {view === "home" && shop.memory[0] && (
              <button
                className="reorder-banner"
                onClick={() => {
                  openGenie();
                  shop.sendChat(
                    `Find my usual ${shop.memory[0].dish} from ${shop.memory[0].restaurant} and check that it still fits my diet and allergens`,
                  );
                }}
              >
                <RotateCcw size={22} />
                <div>
                  <span className="overline">A FAMILIAR FAVOURITE</span>
                  <h3>Your usual {shop.memory[0].dish}?</h3>
                  <p>
                    {shop.memory[0].restaurant} · Let Genie check it for you.
                  </p>
                </div>
                <ArrowRight size={20} />
              </button>
            )}
            {view === "home" && (
              <section className="trust-strip">
                <div>
                  <span>
                    <UtensilsCrossed size={22} />
                  </span>
                  <strong>Good food, your way.</strong>
                  <p>Menus for every kind of craving.</p>
                </div>
                <div>
                  <span>
                    <ShieldCheck size={22} />
                  </span>
                  <strong>Your preferences matter.</strong>
                  <p>Diet and allergens checked before ordering.</p>
                </div>
                <div>
                  <span>
                    <MapPin size={22} />
                  </span>
                  <strong>Follow every step.</strong>
                  <p>From kitchen confirmation to delivery.</p>
                </div>
              </section>
            )}
          </>
        )}
      </main>
      <footer className="site-footer">
        <div className="footer-inner">
          <div>
            <button className="brand" onClick={browse}>
              <span className="brand-icon">
                <UtensilsCrossed size={20} />
              </span>
              twiggy<span className="brand-period">.</span>
            </button>
            <p>
              Good food. Good mood.
              <br />A little more joy in every day.
            </p>
          </div>
          <div className="footer-links">
            <button onClick={openGenie}>Meet Genie</button>
            <button
              onClick={() => {
                setAddressRequired(false);
                setAccountOpen(true);
              }}
            >
              Food preferences
            </button>
            <button onClick={() => setInfo("help")}>Help & FAQs</button>
            <button onClick={() => setInfo("photos")}>Photo credits</button>
          </div>
          <span className="footer-note">
            Made for your next craving.
            <br />
            Bengaluru · Mumbai · Delhi · Hyderabad · Chennai · Pune
          </span>
        </div>
        <div className="footer-bottom">
          © {new Date().getFullYear()} Twiggy. All good things start with good
          food.
        </div>
      </footer>
      <nav className="mobile-nav" aria-label="Mobile navigation">
        <button className={view === "home" ? "active" : ""} onClick={browse}>
          <HomeIcon size={19} />
          Explore
        </button>
        <button onClick={openGenie}>
          <Sparkles size={19} />
          Genie
        </button>
        <button
          className={view === "saved" ? "active" : ""}
          onClick={() => navigate("saved")}
        >
          <Heart size={19} />
          Saved
        </button>
        <button
          className={view === "orders" ? "active" : ""}
          onClick={() => navigate("orders")}
        >
          <ShoppingBag size={19} />
          Orders{active && <i />}
        </button>
      </nav>
      {!genieOpen && view !== "checkout" && (
        <button className="floating-genie" onClick={openGenie}>
          <span>
            <Sparkles size={21} />
          </span>
          <strong>Can’t decide? Ask Genie</strong>
          <ArrowUpRight size={16} />
        </button>
      )}
      {count > 0 &&
        view !== "checkout" &&
        !cartOpen &&
        !genieOpen &&
        !shop.selected && (
          <button className="mobile-cart-bar" onClick={() => setCartOpen(true)}>
            <span>
              <ShoppingBag size={17} />
              {count} items · {money(shop.cart.total)}
            </span>
            View cart <ArrowRight size={17} />
          </button>
        )}
      {active &&
        view !== "orders" &&
        view !== "checkout" &&
        !genieOpen &&
        !shop.selected &&
        !cartOpen && (
          <button
            className="active-order-pill"
            onClick={() => setTrackingId(active.order_id)}
          >
            <span className="live-dot" />
            <div>
              <strong>{STATUS[active.status]?.title}</strong>
              <small>Tap to track your order</small>
            </div>
            <ArrowRight size={16} />
          </button>
        )}
      {shop.notice && (
        <div
          className={`toast ${shop.notice.kind}`}
          role={shop.notice.kind === "error" ? "alert" : "status"}
        >
          {shop.notice.kind === "success" ? (
            <Check size={17} />
          ) : (
            <ShieldCheck size={17} />
          )}
          <span>{shop.notice.text}</span>
          <button
            className="icon-btn"
            aria-label="Dismiss notification"
            onClick={() => shop.setNotice(null)}
          >
            <X size={15} />
          </button>
        </div>
      )}
      {shop.menuLoading && (
        <div className="loading-toast">
          <LoaderCircle size={18} className="spin" /> Finding the good stuff…
        </div>
      )}
      {shop.selected && (
        <RestaurantMenu
          shop={shop}
          onCart={() => setCartOpen(true)}
          onGroup={() => openGroup(shop.selected!.restaurant)}
        />
      )}
      {groupOpen && (
        <GroupOrdersDialog
          shop={shop}
          restaurant={groupRestaurant}
          invite={groupInvite}
          onClose={() => setGroupOpen(false)}
          onCheckout={startCheckout}
          onInviteConsumed={consumeInvite}
          onPreferences={() => {
            setGroupOpen(false);
            setAddressRequired(false);
            setAccountOpen(true);
          }}
        />
      )}
      {cartOpen && (
        <CartDrawer
          shop={shop}
          onClose={() => setCartOpen(false)}
          onCheckout={startCheckout}
        />
      )}
      {accountOpen && (
        <AccountDialog
          shop={shop}
          requireAddress={addressRequired}
          onClose={() => setAccountOpen(false)}
          onSignIn={() => {
            setAccountOpen(false);
            setAuthOpen(true);
          }}
          onSaved={afterAddress}
        />
      )}
      {authOpen && (
        <AuthDialog shop={shop} onClose={() => setAuthOpen(false)} />
      )}
      {genieOpen && (
        <GenieDrawer
          shop={shop}
          onClose={() => setGenieOpen(false)}
          onCheckout={startCheckout}
          onCart={() => {
            setGenieOpen(false);
            setCartOpen(true);
          }}
          onTrack={(id) => {
            setGenieOpen(false);
            setTrackingId(id);
          }}
        />
      )}
      {tracking && (
        <TrackingDialog
          order={tracking}
          onClose={() => setTrackingId(null)}
          onCancel={shop.cancelOrder}
          onReorder={() => reorder(tracking)}
        />
      )}
      {(shop.switchDish || reorderConfirm) && (
        <Dialog
          title="Start a new cart?"
          onClose={() => {
            shop.setSwitchDish(null);
            setReorderConfirm(null);
          }}
          kind="confirm"
        >
          <div className="confirm-content">
            <div className="confirm-icon">
              <ShoppingBag size={28} />
            </div>
            <h2>Start a fresh cart?</h2>
            <p>
              Your cart already has items from{" "}
              {shop.cart.items[0]?.restaurant_name}. Starting a new cart will
              replace those items.
            </p>
            <button
              className="primary-btn"
              disabled={shop.cartBusy}
              onClick={() =>
                reorderConfirm
                  ? reorder(reorderConfirm, true)
                  : shop.switchRestaurant()
              }
            >
              Yes, start a new cart <ArrowRight size={16} />
            </button>
            <button
              className="secondary-btn"
              onClick={() => {
                shop.setSwitchDish(null);
                setReorderConfirm(null);
              }}
            >
              Keep my current cart
            </button>
          </div>
        </Dialog>
      )}
      {info && (
        <Dialog
          title={info === "photos" ? "Photography credits" : "Help & FAQs"}
          onClose={() => setInfo(null)}
          kind="info"
        >
          <CloseButton
            onClick={() => setInfo(null)}
            label="Close information"
          />
          <div className="info-content">
            <span className="overline">A LITTLE GOOD TO KNOW</span>
            <h2>
              {info === "photos"
                ? "Food, through a real lens."
                : "How can we help?"}
            </h2>
            {info === "photos" ? (
              <>
                <p>
                  Food photographs are serving suggestions sourced from Pexels.
                  They illustrate dishes and cuisines, rather than an individual
                  restaurant’s exact plating.
                </p>
                <div className="photo-credits">
                  {sources.map((s) => (
                    <a
                      key={s.file}
                      href={s.source}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <img src={`/food/${s.file}`} alt="" />
                      <span>
                        {s.file.replace(".jpg", "")}
                        {s.photographer && <small>{s.photographer}</small>}
                      </span>
                      <ArrowUpRight size={16} />
                    </a>
                  ))}
                </div>
                <a
                  href="https://www.pexels.com/license/"
                  target="_blank"
                  rel="noreferrer"
                  className="text-btn"
                >
                  Pexels photo license <ArrowUpRight size={13} />
                </a>
              </>
            ) : (
              <div className="faq-list">
                {[
                  {
                    q: "How does ordering work?",
                    a: "Find a restaurant, add dishes, enter your delivery address and review the exact total. Nothing is ordered until you confirm. Orders above ₹2,000 need one more confirmation.",
                  },
                  {
                    q: "Can I order with dietary restrictions?",
                    a: "Yes. Save your diet and allergens in Food preferences. Incompatible dishes are blocked before they enter your cart. Restaurant data cannot guarantee the absence of cross-contact in a real kitchen.",
                  },
                  {
                    q: "Can I cancel my order?",
                    a: "You can cancel while an order is placed or accepted. Once preparation starts, cancellation is no longer available.",
                  },
                  {
                    q: "Is this a real delivery?",
                    a: "The catalogue and ordering flows work with the supplied restaurant dataset. Delivery is simulated and no real restaurant, courier or online payment service is contacted.",
                  },
                  {
                    q: "What can Genie help with?",
                    a: "Ask for a meal by cuisine, budget, spice level, delivery time or dietary preference. You can change quantities, swap dishes and track orders. Genie always shows a preview before ordering.",
                  },
                ].map((f) => (
                  <details key={f.q}>
                    <summary>
                      {f.q}
                      <ChevronDown size={16} />
                    </summary>
                    <p>{f.a}</p>
                  </details>
                ))}
              </div>
            )}
          </div>
        </Dialog>
      )}
    </div>
  );
}
