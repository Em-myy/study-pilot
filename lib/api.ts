import axios from "axios";

export const api = axios.create({
  baseURL: "/api",
  headers: {
    "Content-Type": "application/json",
  },
});

export function getApiErrorMessage(
  error: unknown,
  fallback = "Something went wrong. Please try again.",
): string {
  if (axios.isAxiosError<{ error?: string }>(error)) {
    const serverMessage = error.response?.data?.error;
    if (typeof serverMessage === "string" && serverMessage.trim().length > 0) {
      return serverMessage;
    }
    if (error.code === "ERR_NETWORK" || !error.response) {
      return "Network error. Please check your connection and try again.";
    }
  }
  return fallback;
}
