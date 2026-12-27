"use client";
import { useCallback } from "react";
import {
  ShoppingBag,
  ArrowRight,
  ShieldCheck,
  Clock,
  Trash2,
  MapPin,
} from "lucide-react";
import type { Shop } from "../lib/use-shop";
import { money } from "../lib/api";
import { Dialog, CloseButton, FoodImage, DietMark, Quantity } from "./ui";
export function CartDrawer({
  shop,
  onClose,
  onCheckout,
}: {
  shop: Shop;
  onClose: () => void;
  onCheckout: () => void;
}) {
  const close = useCallback(onClose, [onClose]);
  const count = shop.cart.items.reduce((n, i) => n + i.quantity, 0);
  return (
    <Dialog title="Your cart" onClose={close} kind="cart">
      <div className="drawer-title">
        <div>
          <span className="overline">THE GOOD STUFF</span>
          <h2>
            Your cart <span>{count}</span>
          </h2>
        </div>
        <CloseButton onClick={close} label="Close cart" />
      </div>
      {!count ? (
        <div className="empty-cart">
          <div className="empty-cart-art">
            <ShoppingBag size={43} />
          </div>
          <h3>Your next meal starts here.</h3>
          <p>
            There’s a whole city of good food waiting.
            <br />
            Add something you’re craving.
          </p>
          <button className="primary-btn" onClick={close}>
            Explore restaurants <ArrowRight size={17} />
          </button>
        </div>
      ) : (
        <>
          <div className="cart-restaurant">
            <FoodImage name={shop.cart.items[0].name} />
            <div>
              <small>YOUR ORDER FROM</small>
              <h3>{shop.cart.items[0].restaurant_name}</h3>
              <span>
                <Clock size={12} />
                {shop.cart.eta_minutes} min estimated delivery
              </span>
            </div>
          </div>
          <div className="cart-scroll">
            {shop.cart.items.map((line) => (
              <div className="cart-line" key={line.dish_id}>
                <div className="cart-line-name">
                  <DietMark type={line.veg_type} />
                  <div>
                    <h3>{line.name}</h3>
                    <span>{money(line.unit_price)} each</span>
                  </div>
                  <button
                    className="remove-item"
                    aria-label={`Remove ${line.name}`}
                    disabled={shop.cartBusy || shop.chatBusy}
                    onClick={() => shop.editCart(line.dish_id, 0, "remove")}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
                <div className="cart-line-bottom">
                  <Quantity
                    name={line.name}
                    value={line.quantity}
                    disabled={shop.cartBusy || shop.chatBusy}
                    onChange={(n) => shop.editCart(line.dish_id, n, "set")}
                  />
                  <strong>{money(line.line_total)}</strong>
                </div>
              </div>
            ))}
            <div className="cart-delivery-note">
              <MapPin size={17} />
              <div>
                <strong>Delivering in {shop.profile.city}</strong>
                <p>
                  {shop.profile.address ||
                    "Add your delivery address at checkout"}
                </p>
              </div>
            </div>
            <div className="bill">
              <h3>Bill details</h3>
              <div>
                <span>Item total</span>
                <span>{money(shop.cart.total)}</span>
              </div>
              <div>
                <span>Delivery fee</span>
                <span className="green">FREE</span>
              </div>
              <div className="bill-total">
                <strong>To pay</strong>
                <strong>{money(shop.cart.total)}</strong>
              </div>
            </div>
            {shop.cart.over_budget && (
              <p className="budget-alert">
                This is above your {money(shop.profile.budget)} default budget.
                You’ll confirm the total before ordering.
              </p>
            )}
            <div className="safe-note">
              <ShieldCheck size={17} />
              <p>Checked against your saved diet and allergens.</p>
            </div>
          </div>
          <div className="cart-bottom">
            <button
              className="primary-btn"
              disabled={shop.cartBusy || shop.chatBusy}
              onClick={onCheckout}
            >
              Continue to checkout{" "}
              <span>
                {money(shop.cart.total)} <ArrowRight size={17} />
              </span>
            </button>
            <small>You’ll review everything before placing your order.</small>
          </div>
        </>
      )}
    </Dialog>
  );
}
