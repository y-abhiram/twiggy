"use client";
import { useState, useRef, useEffect, useCallback } from "react";
import {
  Sparkles,
  ArrowUp,
  ArrowRight,
  Plus,
  Check,
  LoaderCircle,
  ChevronDown,
  Flame,
  Leaf,
  Clock,
  ShieldCheck,
  History,
  ShoppingBag,
} from "lucide-react";
import type { Shop } from "../lib/use-shop";
import type { ProviderId } from "../lib/types";
import { STATUS } from "../lib/types";
import { money } from "../lib/api";
import { Dialog, CloseButton } from "./ui";
const TOOLS: Record<string, string> = {
  search_restaurants: "Finding restaurants",
  get_menu: "Checking the menu",
  add_to_cart: "Updating your cart",
  view_cart: "Checking your cart",
  preview_order: "Preparing your order preview",
  place_order: "Confirming your order",
  track_order: "Checking delivery progress",
  cancel_order: "Cancelling your order",
};
export function GenieDrawer({
  shop,
  onClose,
  onCheckout,
  onCart,
  onTrack,
}: {
  shop: Shop;
  onClose: () => void;
  onCheckout: () => void;
  onCart: () => void;
  onTrack: (id: string) => void;
}) {
  const [input, setInput] = useState(""),
    [history, setHistory] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  const close = useCallback(onClose, [onClose]);
  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth" });
  }, [shop.messages]);
  async function send(text = input) {
    if (shop.chatBusy || !text.trim()) return;
    setInput("");
    await shop.sendChat(text);
  }
  const active = shop.orders.find(
    (o) => !["DELIVERED", "CANCELLED"].includes(o.status),
  );
  return (
    <Dialog title="Chat with Genie" onClose={close} kind="genie">
      <header className="genie-header">
        <span className="genie-avatar">
          <Sparkles size={23} />
        </span>
        <div>
          <h2>
            Genie <span>Your food person</span>
          </h2>
          <p>A little help finding exactly what you’re craving.</p>
        </div>
        <CloseButton onClick={close} label="Close Genie" />
      </header>
      <div className="genie-toolbar">
        <span>
          <ShieldCheck size={13} /> Your diet & allergens stay on
        </span>
        <div>
          <button
            className="icon-btn"
            aria-label="Recent conversations"
            onClick={() => setHistory(!history)}
          >
            <History size={16} />
          </button>
          <button
            className="icon-btn"
            aria-label="New conversation"
            disabled={shop.chatBusy}
            onClick={() => {
              shop.newConversation();
              setHistory(false);
            }}
          >
            <Plus size={18} />
          </button>
        </div>
      </div>
      {history && (
        <div className="chat-history">
          {shop.conversations.length ? (
            shop.conversations.map((c) => (
              <button
                key={c.id}
                onClick={() => {
                  shop.loadConversation(c.id);
                  setHistory(false);
                }}
              >
                {c.title}
                <ArrowRight size={13} />
              </button>
            ))
          ) : (
            <p>Your conversations will appear here.</p>
          )}
        </div>
      )}
      <div className="genie-messages" aria-live="polite">
        {!shop.messages.length ? (
          <div className="genie-welcome">
            <div className="genie-welcome-icon">
              <Sparkles size={32} />
            </div>
            <span className="overline">GOOD TASTE. LESS SCROLLING.</span>
            <h3>
              What are you
              <br />
              in the mood for?
            </h3>
            <p>
              Tell me your cravings, budget or dietary needs.
              <br />
              We’ll find something you’ll love.
            </p>
            <div className="genie-prompts">
              {[
                {
                  icon: Flame,
                  title: "Bring on the spice",
                  text: "Find something spicy under ₹300 that fits my diet",
                },
                {
                  icon: Leaf,
                  title: "Something light, please",
                  text: "Find a healthy lunch that fits my diet and default budget",
                },
                {
                  icon: Clock,
                  title: "Hungry. Like, now.",
                  text: "Find a meal that fits my diet and arrives within 30 minutes",
                },
              ].map((p) => (
                <button key={p.title} onClick={() => send(p.text)}>
                  <p.icon size={17} />
                  <span>{p.title}</span>
                  <ArrowRight size={15} />
                </button>
              ))}
            </div>
            {shop.memory[0] && (
              <button
                className="usual-prompt"
                onClick={() =>
                  send(
                    `Check if my usual ${shop.memory[0].dish} from ${shop.memory[0].restaurant} still fits my preferences and add it to my cart`,
                  )
                }
              >
                Your usual {shop.memory[0].dish}? <ArrowRight size={14} />
              </button>
            )}
          </div>
        ) : (
          shop.messages.map((m) => (
            <div className={`chat-message ${m.role}`} key={m.id}>
              {m.role === "assistant" && (
                <span className="message-avatar">
                  <Sparkles size={15} />
                </span>
              )}
              <div className="chat-message-content">
                {m.traces.length > 0 && (
                  <div className="tool-traces">
                    {m.traces.map((t, i) => (
                      <details key={i}>
                        <summary>
                          {t.status === "running" ? (
                            <LoaderCircle className="spin" size={13} />
                          ) : (
                            <Check size={13} />
                          )}
                          <span>
                            {TOOLS[t.name] || t.name.replaceAll("_", " ")}
                          </span>
                          <small>
                            {t.status === "running"
                              ? "In progress"
                              : t.status === "error"
                                ? "Needs attention"
                                : "Done"}
                          </small>
                          <ChevronDown size={12} />
                        </summary>
                        <pre>
                          {JSON.stringify(
                            {
                              tool: t.name,
                              input: t.arguments,
                              output: t.result,
                            },
                            null,
                            2,
                          )}
                        </pre>
                      </details>
                    ))}
                  </div>
                )}
                <p>
                  {m.text ||
                    (shop.chatBusy && (
                      <span className="thinking-dots">
                        <i />
                        <i />
                        <i />
                      </span>
                    ))}
                </p>
                {m.preview && (
                  <div className="chat-preview">
                    <div>
                      <ShoppingBag size={17} />
                      <strong>Your order preview</strong>
                      <span>{money(m.preview.cart.total)}</span>
                    </div>
                    {m.preview.cart.items.map((i) => (
                      <p key={i.dish_id}>
                        {i.quantity} × {i.name}
                      </p>
                    ))}
                    <small>
                      {m.preview.cart.eta_minutes} min · Check the total before
                      confirming
                    </small>
                    {shop.preview?.confirmation_id ===
                      m.preview.confirmation_id && (
                      <button
                        className="primary-btn"
                        disabled={shop.chatBusy}
                        onClick={onCheckout}
                      >
                        Review & confirm <ArrowRight size={15} />
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          ))
        )}
        {active && (
          <button
            className="chat-tracking"
            onClick={() => onTrack(active.order_id)}
          >
            <span className="live-dot" />
            <div>
              <strong>
                {STATUS[active.status]?.title || "Your order is on its way"}
              </strong>
              <small>
                {active.cart.items[0]?.restaurant_name} · Updates live
              </small>
            </div>
            <ArrowRight size={16} />
          </button>
        )}
        <div ref={bottom} />
      </div>
      {shop.cart.items.length > 0 && (
        <section className="genie-live-cart" aria-label="Live cart">
          <div>
            <ShoppingBag size={15} />
            <strong>Your live cart</strong>
            <span>{money(shop.cart.total)}</span>
          </div>
          <p>
            {shop.cart.items
              .slice(0, 2)
              .map((i) => `${i.quantity} × ${i.name}`)
              .join(" · ")}
            {shop.cart.items.length > 2
              ? ` · +${shop.cart.items.length - 2} more`
              : ""}
          </p>
          <button onClick={onCart}>
            View cart <ArrowRight size={13} />
          </button>
        </section>
      )}
      <div className="genie-composer">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          <textarea
            aria-label="Message Genie"
            placeholder="Tell me what sounds good…"
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={shop.chatBusy}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
          />
          <button
            type="submit"
            aria-label="Send message"
            disabled={shop.chatBusy || !input.trim()}
          >
            {shop.chatBusy ? (
              <LoaderCircle className="spin" size={19} />
            ) : (
              <ArrowUp size={19} />
            )}
          </button>
        </form>
        <div className="genie-composer-footer">
          <span>You always confirm before we order.</span>
          <div>
            <Sparkles size={11} />
            <select
              aria-label="AI provider"
              value={shop.provider}
              onChange={(e) =>
                shop.selectProvider(e.target.value as ProviderId)
              }
            >
              {[
                { id: "groq", name: "Groq" },
                { id: "gemini", name: "Gemini" },
                { id: "openai", name: "OpenAI / GPT" },
              ].map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <ChevronDown size={10} />
          </div>
        </div>
      </div>
    </Dialog>
  );
}
