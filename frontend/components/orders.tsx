"use client";
import { useCallback, useState } from "react";
import {
  ArrowRight,
  ShoppingBag,
  Check,
  MapPin,
  ChefHat,
  Bike,
  PackageCheck,
  RotateCcw,
  LoaderCircle,
} from "lucide-react";
import type { Order } from "../lib/types";
import { STEPS, STATUS } from "../lib/types";
import { money, label } from "../lib/api";
import { Dialog, CloseButton, FoodImage } from "./ui";
export function OrdersPage({
  orders,
  onBrowse,
  onTrack,
  onReorder,
}: {
  orders: Order[];
  onBrowse: () => void;
  onTrack: (o: Order) => void;
  onReorder: (o: Order) => void;
}) {
  return (
    <section className="orders-page">
      <div className="page-title">
        <span className="overline">GOOD MEALS, GOOD MEMORIES</span>
        <h1>Your orders</h1>
        <p>Follow your meal’s journey or bring back a favourite.</p>
      </div>
      {orders.length ? (
        <div className="order-list">
          {orders.map((o) => (
            <article className="order-card" key={o.order_id}>
              <FoodImage name={o.cart.items[0]?.name} />
              <div className="order-card-content">
                <div className="order-card-title">
                  <h3>{o.cart.items[0]?.restaurant_name}</h3>
                  <span className={`order-status ${o.status.toLowerCase()}`}>
                    {!["DELIVERED", "CANCELLED"].includes(o.status) && <i />}
                    {label(o.status).replaceAll("_", " ")}
                  </span>
                </div>
                <p>
                  {o.cart.items
                    .map((i) => `${i.quantity} × ${i.name}`)
                    .join(" · ")}
                </p>
                <div className="order-card-meta">
                  <span>
                    {new Date(o.created_at * 1000).toLocaleDateString("en-IN", {
                      day: "numeric",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                  <span>#{o.order_id.slice(0, 8)}</span>
                  <strong>{money(o.cart.total)}</strong>
                </div>
                <div className="order-card-actions">
                  <button className="secondary-btn" onClick={() => onTrack(o)}>
                    {["DELIVERED", "CANCELLED"].includes(o.status)
                      ? "View order"
                      : "Track order"}{" "}
                    <ArrowRight size={15} />
                  </button>
                  <button className="text-btn" onClick={() => onReorder(o)}>
                    <RotateCcw size={14} /> Order again
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="empty-state large">
          <div className="empty-cart-art">
            <ShoppingBag size={40} />
          </div>
          <h2>Your first favourite is waiting.</h2>
          <p>Once you order, you can track your meals and reorder them here.</p>
          <button className="primary-btn" onClick={onBrowse}>
            Find something delicious <ArrowRight size={17} />
          </button>
        </div>
      )}
    </section>
  );
}
const STEP_ICONS = [ShoppingBag, Check, ChefHat, Bike, PackageCheck];
export function TrackingDialog({
  order: o,
  onClose,
  onCancel,
  onReorder,
}: {
  order: Order;
  onClose: () => void;
  onCancel: (id: string) => Promise<void>;
  onReorder: () => void;
}) {
  const close = useCallback(onClose, [onClose]);
  const [confirmCancel, setConfirmCancel] = useState(false),
    [cancelling, setCancelling] = useState(false),
    [error, setError] = useState("");
  const current = STEPS.indexOf(o.status);
  const info = STATUS[o.status] || STATUS.PLACED;
  return (
    <Dialog
      title={`Track order ${o.order_id.slice(0, 8)}`}
      onClose={close}
      kind="tracking"
    >
      <div className="tracking-heading">
        <span className="overline">
          ORDER #{o.order_id.slice(0, 8).toUpperCase()}
        </span>
        <CloseButton onClick={close} label="Close tracking" />
        <div
          className={`tracking-main-icon ${o.status === "CANCELLED" ? "cancelled" : ""}`}
        >
          {o.status === "DELIVERED" ? (
            <PackageCheck size={30} />
          ) : o.status === "OUT_FOR_DELIVERY" ? (
            <Bike size={30} />
          ) : (
            <ChefHat size={30} />
          )}
        </div>
        <h2>{info.title}</h2>
        <p>{info.detail}</p>
        {!["DELIVERED", "CANCELLED"].includes(o.status) && (
          <span className="live-status">
            <i /> Updating live
          </span>
        )}
      </div>
      <div
        className="delivery-map"
        aria-label="Illustrative overview of the restaurant and your delivery address"
      >
        <svg viewBox="0 0 600 230" role="img">
          <title>Illustrative delivery route</title>
          <rect width="600" height="230" fill="#f2f0e7" />
          <path
            d="M0 50H600M0 120H600M0 190H600M90 0V230M250 0V230M430 0V230M560 0V230"
            stroke="#fff"
            strokeWidth="19"
          />
          <path
            d="M0 52H600M0 121H600M0 191H600M90 0V230M250 0V230M430 0V230M560 0V230"
            stroke="#e5e0d3"
            strokeWidth="1"
          />
          <rect x="109" y="67" width="116" height="35" rx="8" fill="#e1ead6" />
          <rect x="276" y="140" width="122" height="28" rx="8" fill="#e1ead6" />
          <rect x="456" y="65" width="80" height="34" rx="8" fill="#e1ead6" />
          <path
            d="M90 160V120H430V70"
            fill="none"
            stroke="#fff"
            strokeWidth="12"
          />
          <path
            d="M90 160V120H430V70"
            fill="none"
            stroke={o.status === "CANCELLED" ? "#a1a09c" : "#f27035"}
            strokeWidth="5"
            strokeDasharray="8 5"
            strokeLinecap="round"
          />
          <circle
            cx="90"
            cy="160"
            r="18"
            fill="#fff"
            stroke="#2d694f"
            strokeWidth="3"
          />
          <text x="90" y="165" textAnchor="middle" fontSize="15" fill="#2d694f">
            K
          </text>
          <circle
            cx="430"
            cy="70"
            r="18"
            fill="#fff"
            stroke="#f27035"
            strokeWidth="3"
          />
          <text x="430" y="75" textAnchor="middle" fontSize="15" fill="#df612b">
            H
          </text>
          <text x="90" y="201" textAnchor="middle" fontSize="12" fill="#67635c">
            Kitchen
          </text>
          <text x="430" y="35" textAnchor="middle" fontSize="12" fill="#67635c">
            Your doorstep
          </text>
        </svg>
        <span>Illustrative route · {o.delivery.city || "Your city"}</span>
      </div>
      <div className="tracking-body">
        {o.status !== "CANCELLED" && (
          <ol className="order-timeline">
            {STEPS.map((s, i) => {
              const Icon = STEP_ICONS[i];
              const event = o.history.find((h) => h.status === s);
              return (
                <li
                  key={s}
                  className={`${i <= current ? "complete" : ""} ${i === current ? "current" : ""}`}
                >
                  <span className="timeline-icon">
                    <Icon size={17} />
                  </span>
                  <div>
                    <strong>
                      {
                        [
                          "Order placed",
                          "Restaurant confirmed",
                          "Preparing your meal",
                          "Out for delivery",
                          "Delivered",
                        ][i]
                      }
                    </strong>
                    <p>
                      {event
                        ? new Date(event.at * 1000).toLocaleTimeString(
                            "en-IN",
                            { hour: "2-digit", minute: "2-digit" },
                          )
                        : "Coming up"}
                    </p>
                  </div>
                  {i < current && <Check size={16} />}
                </li>
              );
            })}
          </ol>
        )}
        <div className="tracking-address">
          <MapPin size={19} />
          <div>
            <small>DELIVERING TO</small>
            <strong>
              {o.delivery.address || "Address saved with this order"}
            </strong>
            <span>{o.delivery.city}</span>
          </div>
        </div>
        <div className="tracking-order-summary">
          <h3>{o.cart.items[0]?.restaurant_name}</h3>
          {o.cart.items.map((i) => (
            <div key={i.dish_id}>
              <span>
                {i.quantity} × {i.name}
              </span>
              <strong>{money(i.line_total)}</strong>
            </div>
          ))}
          <div className="tracking-total">
            <strong>Total</strong>
            <strong>{money(o.cart.total)}</strong>
          </div>
          <p>Pay on delivery · No online payment collected</p>
        </div>
        <p className="sandbox-note">
          Delivery is simulated for this test order. This is not a live courier
          location.
        </p>
        {["PLACED", "ACCEPTED"].includes(o.status) &&
          (confirmCancel ? (
            <div className="cancel-confirm">
              <strong>Cancel this order?</strong>
              <p>You can cancel before the kitchen starts preparing it.</p>
              <div>
                <button
                  className="secondary-btn"
                  onClick={() => setConfirmCancel(false)}
                >
                  Keep my order
                </button>
                <button
                  className="danger-btn"
                  disabled={cancelling}
                  onClick={async () => {
                    setCancelling(true);
                    try {
                      await onCancel(o.order_id);
                      setConfirmCancel(false);
                    } catch (e) {
                      setError((e as Error).message);
                    } finally {
                      setCancelling(false);
                    }
                  }}
                >
                  {cancelling ? (
                    <LoaderCircle className="spin" size={14} />
                  ) : null}
                  Yes, cancel
                </button>
              </div>
            </div>
          ) : (
            <button
              className="cancel-order-btn"
              onClick={() => setConfirmCancel(true)}
            >
              Cancel order
            </button>
          ))}
        {["DELIVERED", "CANCELLED"].includes(o.status) && (
          <button className="primary-btn" onClick={onReorder}>
            <RotateCcw size={16} /> Order this meal again
          </button>
        )}
        {error && <p className="form-error">{error}</p>}
      </div>
    </Dialog>
  );
}
