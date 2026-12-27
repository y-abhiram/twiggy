import type { ProfileData } from "./types";
const configuredOrigin =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
export const API =
  configuredOrigin === "same-origin" ? "" : configuredOrigin.replace(/\/$/, "");
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
  ) {
    super(message);
  }
}
export async function request<T>(
  path: string,
  token = "",
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body) headers.set("Content-Type", "application/json");
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(API + path, { ...options, headers });
  const data = await response
    .json()
    .catch(() => ({ detail: "Something went wrong. Please try again." }));
  if (!response.ok) {
    const message =
      typeof data.detail === "string"
        ? data.detail
        : Array.isArray(data.detail)
          ? data.detail.map((d: { msg: string }) => d.msg).join(". ")
          : "Something went wrong. Please try again.";
    throw new ApiError(message, response.status, data.code);
  }
  return data as T;
}
export function profileData(profile: ProfileData): ProfileData {
  return {
    diet: profile.diet,
    allergens: profile.allergens,
    city: profile.city,
    budget: profile.budget,
    address: profile.address,
    lat: profile.lat,
    lng: profile.lng,
  };
}
export function catalogueParams(profile: ProfileData) {
  const p = new URLSearchParams({ city: profile.city, diet: profile.diet });
  profile.allergens.forEach((a) => p.append("allergens", a));
  if (profile.lat != null && profile.lng != null) {
    p.set("lat", String(profile.lat));
    p.set("lng", String(profile.lng));
  }
  return p;
}
export const money = (value: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(value);
export const label = (value: string) =>
  value.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());
export async function consumeSSE(
  response: Response,
  callback: (name: string, data: Record<string, any>) => void,
) {
  if (!response.ok) {
    const data = await response
      .json()
      .catch(() => ({ detail: "Please try again." }));
    throw new ApiError(data.detail || "Please try again.", response.status);
  }
  const reader = response.body?.getReader();
  if (!reader)
    throw new Error(
      "Your browser could not open this connection. Please retry.",
    );
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let end;
      while ((end = buffer.indexOf("\n\n")) !== -1) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        let name = "message";
        const data: string[] = [];
        for (const line of block.split("\n")) {
          if (line.startsWith("event:")) name = line.slice(6).trim();
          if (line.startsWith("data:")) data.push(line.slice(5).trim());
        }
        if (data.length) callback(name, JSON.parse(data.join("\n")));
      }
      if (done) break;
    }
  } finally {
    reader.releaseLock();
  }
}
