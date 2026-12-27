export const CUISINES = [
  { name: "Biryani", image: "biryani", hint: "Comfort in a bowl" },
  { name: "South Indian", image: "dosa", hint: "Crispy, soft, delicious" },
  { name: "North Indian", image: "thali", hint: "All your favourites" },
  { name: "Chinese", image: "noodles", hint: "A little wok magic" },
  { name: "Street Food", image: "chaat", hint: "Big little cravings" },
  { name: "Healthy", image: "salad", hint: "Feel-good food" },
  { name: "Desserts", image: "dessert", hint: "Sweet endings" },
  { name: "Seafood", image: "seafood", hint: "Coastal cravings" },
];
export function foodPhoto(name = "", cuisine = "") {
  const n = name.toLowerCase();
  if (/brownie|chocolate/.test(n)) return "/food/brownie.jpg";
  if (/rasmalai|custard/.test(n)) return "/food/rasmalai.jpg";
  if (/dal makhani/.test(n)) return "/food/dal.jpg";
  if (/gulab|chikki/.test(n)) return "/food/dessert.jpg";
  if (/biryani|rice|khichdi/.test(n)) return "/food/biryani.jpg";
  if (/dosa|paratha/.test(n)) return "/food/dosa.jpg";
  if (/idli|vada|upma/.test(n)) return "/food/idli.jpg";
  if (/salad|sprout|bowl/.test(n)) return "/food/salad.jpg";
  if (/puri|bhaji|pav|bhel|dabeli|roll/.test(n)) return "/food/chaat.jpg";
  if (/noodle|fried rice|manchurian|kung pao/.test(n))
    return "/food/noodles.jpg";
  if (/fish|prawn|crab/.test(n)) return "/food/seafood.jpg";
  if (/paneer/.test(n)) return "/food/paneer.jpg";
  if (/chicken|rogan|makhani/.test(n)) return "/food/curry.jpg";
  return `/food/${CUISINES.find((c) => c.name === cuisine)?.image || "thali"}.jpg`;
}
export function dishDescription(name: string, spice: number) {
  const flavour =
    spice >= 4
      ? "Boldly spiced"
      : spice <= 2
        ? "Gently spiced"
        : "Perfectly spiced";
  const n = name.toLowerCase();
  if (n.includes("biryani"))
    return `${flavour} rice, layered with aromatics. A comfort-food favourite.`;
  if (n.includes("dosa"))
    return "Golden, crisp and full of flavour. A South Indian favourite.";
  if (n.includes("idli"))
    return "Soft, steamed rice cakes, served South Indian style.";
  if (/salad|sprout/.test(n))
    return "A fresh, colourful pick for a lighter meal.";
  if (/gulab|rasmalai|brownie|custard/.test(n))
    return "A sweet little finish to a very good meal.";
  return `${flavour} and prepared fresh by the kitchen.`;
}
