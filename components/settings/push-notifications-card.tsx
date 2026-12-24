"use client";

import { useEffect, useState } from "react";
import { Bell, BellOff, BellRing, Loader2, Smartphone } from "lucide-react";
import { api, getApiErrorMessage } from "@/lib/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { AlertModal } from "../layout/confirm-dialog";

const urlBase64ToUint8Array = (
  base64String: string,
): Uint8Array<ArrayBuffer> => {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
};

const detectPlatform = (): "web" | "ios" | "android" => {
  const ua = navigator.userAgent;
  if (
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  ) {
    return "ios";
  }
  if (/Android/i.test(ua)) {
    return "android";
  }
  return "web";
};

const isStandaloneMode = (): boolean => {
  const iosStandalone = (navigator as Navigator & { standalone?: boolean })
    .standalone;
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    iosStandalone === true
  );
};

const PushNotificationsCard = () => {
  const [ready, setReady] = useState(false);
  const [supported, setSupported] = useState(false);
  const [needsIosInstall, setNeedsIosInstall] = useState(false);
  const [permission, setPermission] =
    useState<NotificationPermission>("default");
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [alertState, setAlertState] = useState<{
    title: string;
    description: string;
    tone: "info" | "error";
  } | null>(null);

  useEffect(() => {
    let cancelled = false;

    const checkState = async () => {
      const platform = detectPlatform();
      const standalone = isStandaloneMode();

      if (platform === "ios" && !standalone) {
        if (!cancelled) {
          setNeedsIosInstall(true);
          setReady(true);
        }
        return;
      }

      const canPush =
        "serviceWorker" in navigator &&
        "PushManager" in window &&
        "Notification" in window;

      if (!canPush) {
        if (!cancelled) {
          setSupported(false);
          setReady(true);
        }
        return;
      }

      if (!cancelled) {
        setSupported(true);
        setPermission(Notification.permission);
      }

      try {
        const existingReg = await navigator.serviceWorker.getRegistration("/");
        const existingSub = await existingReg?.pushManager.getSubscription();
        if (!cancelled) {
          setSubscribed(Boolean(existingSub));
        }
      } catch {
        // Ignore registration check error on initial load
      } finally {
        if (!cancelled) {
          setReady(true);
        }
      }
    };

    void checkState();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleEnable = async () => {
    const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
    if (!publicKey) {
      setAlertState({
        title: "Push Not Configured",
        description:
          "NEXT_PUBLIC_VAPID_PUBLIC_KEY is missing in your environment variables.",
        tone: "error",
      });
      return;
    }

    setBusy(true);
    try {
      const result = await Notification.requestPermission();
      setPermission(result);
      if (result !== "granted") {
        setAlertState({
          title: "Permission Blocked",
          description:
            "Notifications were denied. Enable them in your browser or device settings and try again.",
          tone: "error",
        });
        return;
      }

      await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      const registration = await navigator.serviceWorker.ready;

      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey),
        });
      }

      const json = subscription.toJSON();
      if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
        throw new Error("Browser returned an incomplete push subscription.");
      }

      await api.post("/notifications/subscribe", {
        channel: "web_push",
        platform: detectPlatform(),
        target: json.endpoint,
        p256dh: json.keys.p256dh,
        auth: json.keys.auth,
      });

      setSubscribed(true);
      setAlertState({
        title: "Notifications Enabled",
        description:
          "This device will now receive StudyPilot block reminders and break alerts.",
        tone: "info",
      });
    } catch (err) {
      setAlertState({
        title: "Subscription Failed",
        description: getApiErrorMessage(
          err,
          "Could not enable push notifications on this device.",
        ),
        tone: "error",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDisable = async () => {
    setBusy(true);
    try {
      const registration = await navigator.serviceWorker.getRegistration("/");
      const subscription = await registration?.pushManager.getSubscription();

      if (subscription) {
        const endpoint = subscription.endpoint;
        await subscription.unsubscribe();
        await api.delete("/notifications/subscribe", {
          data: { target: endpoint },
        });
      }

      setSubscribed(false);
      setAlertState({
        title: "Notifications Disabled",
        description:
          "This device has been removed from StudyPilot push alerts.",
        tone: "info",
      });
    } catch (err) {
      setAlertState({
        title: "Unsubscribe Failed",
        description: getApiErrorMessage(
          err,
          "Could not disable push notifications on this device.",
        ),
        tone: "error",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-3">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <Bell className="h-4 w-4 text-primary" />
            Push Notifications
          </CardTitle>
          <CardDescription>
            Receive study block reminders and break-end alerts on this device.
          </CardDescription>
        </div>
        {ready && (
          <Badge variant={subscribed ? "default" : "secondary"}>
            {subscribed ? "Active" : "Off"}
          </Badge>
        )}
      </CardHeader>

      <CardContent className="space-y-3">
        {!ready ? (
          <p className="text-sm text-muted-foreground">
            Checking device notification support...
          </p>
        ) : needsIosInstall ? (
          <div className="flex items-start gap-3 rounded-lg border bg-muted/40 p-3 text-sm">
            <Smartphone className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
            <p className="text-muted-foreground">
              On iOS, Web Push only works after adding StudyPilot to your Home
              Screen. Tap{" "}
              <span className="font-medium text-foreground">Share</span> →{" "}
              <span className="font-medium text-foreground">
                Add to Home Screen
              </span>{" "}
              (with{" "}
              <span className="font-medium text-foreground">
                Open as Web App
              </span>{" "}
              enabled), then reopen the app here to subscribe.
            </p>
          </div>
        ) : !supported ? (
          <p className="text-sm text-muted-foreground">
            Push notifications are not supported in this browser context. Open
            StudyPilot over HTTPS (or localhost) in a modern browser.
          </p>
        ) : (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-muted-foreground">
              {subscribed
                ? "This device is subscribed to server push reminders."
                : permission === "denied"
                  ? "Notifications are blocked in your browser site settings."
                  : "Enable push alerts for this browser or installed PWA."}
            </p>

            {subscribed ? (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={handleDisable}
              >
                {busy ? (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                ) : (
                  <BellOff className="mr-1.5 h-4 w-4" />
                )}
                Disable
              </Button>
            ) : (
              <Button
                type="button"
                disabled={busy || permission === "denied"}
                onClick={handleEnable}
              >
                {busy ? (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                ) : (
                  <BellRing className="mr-1.5 h-4 w-4" />
                )}
                Enable Notifications
              </Button>
            )}
          </div>
        )}
      </CardContent>

      <AlertModal
        open={alertState !== null}
        onOpenChange={(open) => {
          if (!open) setAlertState(null);
        }}
        title={alertState?.title ?? "Notice"}
        description={alertState?.description ?? ""}
        tone={alertState?.tone ?? "info"}
      />
    </Card>
  );
};

export default PushNotificationsCard;
