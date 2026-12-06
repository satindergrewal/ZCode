/* oxlint-disable eslint(max-lines) */
/**
 * WelcomeScreen: OAuth / API key sign-in.
 *
 * OAuth flow driven by the useOAuth hook.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { LoaderCircle, TriangleAlertIcon } from "lucide-react";
import {
  type OAuthProviderMeta,
  BIGMODEL_PROVIDER_ID,
  ZAI_PROVIDER_ID,
  ZAI_CN_PROVIDER_ID,
} from "@zcode/shared";
import {
  TID_LOGIN_REGION_SWITCH,
  TID_LOGIN_USE_API_KEY_BUTTON,
  TID_OAUTH_CANCEL,
  TID_OAUTH_COPY_LOGIN_LINK,
  TID_OAUTH_ERROR,
  TID_OAUTH_LOGIN_BUTTON,
} from "@zcode/shared/test-ids";
import { Alert, AlertDescription } from "./components/ui/alert.js";
import { Button } from "./components/ui/button.js";
import { ZCodeAboutLogo } from "@/components/ui/ZCodeAboutLogo.js";
import { useOAuth } from "./hooks/useOAuth.js";
import { usePlatform } from "./hooks/usePlatform.js";
import { useZCodeIntl } from "./i18n/IntlProvider.js";
import { LoginApiKeyForm } from "./login/LoginApiKeyForm.js";
import { ThemeHeroVisual } from "./openWorkspacePageThemeHero.js";
import { useZCodeStore } from "./store/StoreProvider.js";
import { DesktopOverlayWindowControls } from "@/DesktopOverlayWindowControls.js";
import { toast } from "@/components/ui/toast.js";
import type { useCredentialStoreRecovery } from "@/hooks/useCredentials.js";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
} from "@/components/ui/alert-dialog.js";

export function CredentialStoreRecovery({
  recovery,
}: {
  recovery: ReturnType<typeof useCredentialStoreRecovery>;
}) {
  const { intl } = useZCodeIntl();
  const [confirming, setConfirming] = useState(false);
  const text = (id: Parameters<typeof intl.formatMessage>[0]["id"]) => intl.formatMessage({ id });
  return (
    <main
      data-testid="credential-store-recovery"
      className="relative flex min-h-dvh items-center justify-center bg-background p-4 text-foreground"
    >
      <DesktopOverlayWindowControls />
      <section className="w-full max-w-md space-y-4 rounded-2xl border border-popover-border bg-background p-6 text-ui-base shadow-md">
        <h1 className="text-ui-lg font-semibold">{text("login.credentialStore.title")}</h1>
        <p className="text-foreground-subtle">
          {text(
            recovery.state?.status === "recovered"
              ? "login.credentialStore.done"
              : recovery.state?.status === "changed"
                ? "login.credentialStore.changed"
                : "login.credentialStore.description",
          )}
        </p>
        {recovery.state?.status === "recovered" && (
          <p className="break-all text-ui-sm text-foreground-subtle">{recovery.state.backupPath}</p>
        )}
        {recovery.failed && (
          <Alert variant="destructive" data-testid="credential-store-recovery-error">
            <AlertDescription>{text("login.credentialStore.failed")}</AlertDescription>
          </Alert>
        )}
        {recovery.state?.status === "corrupt" ? (
          <Button
            data-testid="credential-store-recovery-open"
            disabled={recovery.busy}
            onClick={() => setConfirming(true)}
          >
            {text("login.credentialStore.restore")}
          </Button>
        ) : (
          <Button
            data-testid="credential-store-recovery-reload"
            onClick={() => window.location.reload()}
          >
            {text("login.credentialStore.reload")}
          </Button>
        )}
      </section>
      <AlertDialog
        open={confirming}
        onOpenChange={(open) => {
          if (!recovery.busy) setConfirming(open);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{text("login.credentialStore.restore")}</AlertDialogTitle>
            <AlertDialogDescription>{text("login.credentialStore.confirm")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              data-testid="credential-store-recovery-cancel"
              disabled={recovery.busy}
            >
              {text("common.cancel")}
            </AlertDialogCancel>
            <Button
              variant="destructive"
              data-testid="credential-store-recovery-confirm"
              disabled={recovery.busy}
              onClick={async () => {
                await recovery.recover();
                setConfirming(false);
              }}
            >
              {text("login.credentialStore.restore")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  );
}

const LOGIN_TERMS_URL = "https://zcode.z.ai/terms";
const LOGIN_PRIVACY_URL = "https://zcode.z.ai/privacy";

interface WelcomeScreenProps {
  mode: LoginScreenMode;
  onComplete: (reason: LoginCompleteReason) => void | Promise<void>;
}

/**
 * Login screen mode:
 * - "startup": first-run / provider gate — API-key (custom provider) form only,
 *   no OAuth provider buttons. Other logins live in Settings → Model settings.
 * - "login-entry": explicitly opened from a settings/agent login entry — single-provider
 *   login (with region switch) + API-key toggle.
 */
export type LoginScreenMode = "startup" | "login-entry";

export type LoginCompleteReason = "oauth" | "apiKey" | "skip";

/** Login region display state; real region routing lands once the Z.ai domestic first-party login provider is ready. */
type SingleLoginRegion = "domestic" | "global";

/** Region display state follows the UI language: English defaults to global, Chinese to domestic. */
export function resolveLoginRegionForLocale(locale: string): SingleLoginRegion {
  return locale === "en-US" ? "global" : "domestic";
}

export function WelcomeScreen({ mode, onComplete }: WelcomeScreenProps) {
  const { intl } = useZCodeIntl();
  const platform = usePlatform();
  return (
    <main className="relative h-full min-h-dvh overflow-hidden bg-background text-foreground">
      <ThemeHeroVisual className="absolute inset-0" />
      {/* Native drag hit-testing ignores pointer-events/z-index; the drag layer avoids window controls and declares before no-drag areas. */}
      <div className="pointer-events-none absolute left-0 top-0 right-0 z-10 flex h-12 items-center [app-region:drag] platform-windows-desktop:right-[134px] platform-linux-desktop:right-[134px]" />
      <DesktopOverlayWindowControls />
      {/* On short windows the expanded form's absolutely-positioned agreement would cover the
          actions; one shared scroll layout keeps both reachable, window controls stay outside. */}
      <div className="relative z-10 flex h-dvh flex-col items-center overflow-y-auto px-4 pb-6 pt-14 sm:px-6">
        <div className="flex w-full flex-1 shrink-0 items-center justify-center py-6">
          <section className="flex w-full max-w-sm shrink-0 flex-col gap-7 rounded-2xl bg-background p-8 text-ui-base/relaxed shadow-md sm:p-10">
            <LoginPanel mode={mode} active onComplete={onComplete} />
          </section>
        </div>
        <footer className="pointer-events-none flex shrink-0 flex-col items-center gap-2 text-center text-ui-xs text-foreground-subtle">
          <p className="flex flex-wrap items-center justify-center gap-x-1">
            <span>{intl.formatMessage({ id: "login.agreement.prefix" })}</span>
            <button
              type="button"
              className="pointer-events-auto rounded-sm underline-offset-2 transition-colors hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => {
                void platform.openExternal(LOGIN_TERMS_URL);
              }}
            >
              {intl.formatMessage({ id: "login.agreement.terms" })}
            </button>
            <span>{intl.formatMessage({ id: "login.agreement.conjunction" })}</span>
            <button
              type="button"
              className="pointer-events-auto rounded-sm underline-offset-2 transition-colors hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => {
                void platform.openExternal(LOGIN_PRIVACY_URL);
              }}
            >
              {intl.formatMessage({ id: "login.agreement.privacy" })}
            </button>
          </p>
          <p>{intl.formatMessage({ id: "login.copyright" })}</p>
        </footer>
      </div>
    </main>
  );
}

interface LoginPanelProps {
  mode: LoginScreenMode;
  active: boolean;
  onComplete: (reason: LoginCompleteReason) => void | Promise<void>;
}

interface ActiveLoginEntryAttempt {
  id: number;
  providerId: OAuthProviderMeta["id"];
}

export function shouldCompleteProviderLoginAttempt(params: {
  attempt: ActiveLoginEntryAttempt | null;
  successProvider: OAuthProviderMeta["id"] | null;
}): boolean {
  return !params.attempt || params.successProvider === params.attempt.providerId;
}

export function shouldCompleteLoginFromExistingUser(params: {
  hasUser: boolean;
  attempt: ActiveLoginEntryAttempt | null;
}): boolean {
  return params.hasUser && !params.attempt;
}

export function LoginPanel({ mode, active, onComplete }: LoginPanelProps) {
  const { intl, locale, setLocalePreference } = useZCodeIntl();
  const {
    startLogin,
    cancel,
    reset,
    status,
    error,
    providers,
    loadingProviders,
    pendingProvider,
    authorizeUrl,
    refreshProviders,
  } = useOAuth();
  const user = useZCodeStore((s) => s.user);
  const oauthError = useZCodeStore((s) => s.oauthError);
  const setOAuthError = useZCodeStore((s) => s.setOAuthError);
  const oauthSuccessSeq = useZCodeStore((s) => s.oauthSuccessSeq);
  const lastOAuthSuccessProvider = useZCodeStore((s) => s.lastOAuthSuccessProvider);
  const loginEntryRequest = useZCodeStore((s) => s.loginEntryRequest);
  const clearLoginEntryRequest = useZCodeStore((s) => s.clearLoginEntryRequest);
  const markLoginEntryAttemptStatus = useZCodeStore((s) => s.markLoginEntryAttemptStatus);
  const [loginMode, setLoginMode] = useState<"providers" | "apiKey">("providers");
  const [loginRegion, setLoginRegion] = useState<SingleLoginRegion>(() =>
    resolveLoginRegionForLocale(locale),
  );
  const loginRegionUserSelectedRef = useRef(false);
  const wasActiveRef = useRef(active);
  const consumedLoginRequestRef = useRef<number | null>(null);
  const observedOAuthSuccessSeqRef = useRef(oauthSuccessSeq);
  const lastAttemptProviderRef = useRef<OAuthProviderMeta["id"] | null>(null);
  const activeLoginEntryAttemptRef = useRef<ActiveLoginEntryAttempt | null>(null);
  const shownLoginErrorRef = useRef<string | null>(null);

  const finishActiveLoginEntryAttempt = useCallback(
    (status: "succeeded" | "cancelled" | "failed") => {
      const attempt = activeLoginEntryAttemptRef.current;
      if (!attempt) {
        return;
      }
      activeLoginEntryAttemptRef.current = null;
      markLoginEntryAttemptStatus(attempt.id, status);
    },
    [markLoginEntryAttemptStatus],
  );

  const startTrackedLogin = useCallback(
    (
      provider: OAuthProviderMeta["id"],
      options?: Parameters<typeof startLogin>[1],
      loginEntryAttemptId?: number,
    ) => {
      const activeAttempt = activeLoginEntryAttemptRef.current;
      if (activeAttempt && activeAttempt.id !== loginEntryAttemptId) {
        // A new login flow must not leave the previous purchase intent waiting.
        finishActiveLoginEntryAttempt("cancelled");
      }
      // A stale oauthError left in the store shows failure and waiting copy together once
      // the new flow waits (e.g. fail, close the login entry, auto-resume from settings).
      shownLoginErrorRef.current = null;
      setOAuthError(null);
      if (loginEntryAttemptId !== undefined) {
        activeLoginEntryAttemptRef.current = {
          id: loginEntryAttemptId,
          providerId: provider,
        };
        markLoginEntryAttemptStatus(loginEntryAttemptId, "waiting");
      }
      lastAttemptProviderRef.current = provider;
      return startLogin(provider, options);
    },
    [finishActiveLoginEntryAttempt, markLoginEntryAttemptStatus, setOAuthError, startLogin],
  );

  const visibleProviders = useMemo(() => resolveVisibleLoginProviders(providers), [providers]);
  const loginProvider = useMemo(
    () => resolveSingleLoginProvider(visibleProviders, loginRegion),
    [visibleProviders, loginRegion],
  );

  // The locale may only resolve after mount (e.g. system preference); until the user picks
  // a region manually, keep the region following the locale.
  useEffect(() => {
    if (loginRegionUserSelectedRef.current) {
      return;
    }
    setLoginRegion(resolveLoginRegionForLocale(locale));
  }, [locale]);

  useEffect(() => {
    if (active) {
      void refreshProviders();
    }
  }, [active, refreshProviders]);

  useEffect(() => {
    if (
      !active ||
      !loginEntryRequest?.providerId ||
      consumedLoginRequestRef.current === loginEntryRequest.id
    ) {
      return;
    }

    consumedLoginRequestRef.current = loginEntryRequest.id;
    clearLoginEntryRequest(loginEntryRequest.id);
    // Provider entries used to bypass this page and fire OAuth directly, hiding
    // waiting/cancel/error states. On open, auto-start the requested provider through
    // the shared loading flow, with a request id guarding strict-mode double fires.
    void startTrackedLogin(
      loginEntryRequest.providerId,
      {
        purpose: loginEntryRequest.purpose,
      },
      loginEntryRequest.id,
    );
  }, [active, clearLoginEntryRequest, loginEntryRequest, startTrackedLogin]);

  // Root writes oauthError on callback failure; this page renders it.
  useEffect(() => {
    if (oauthError && active) {
      finishActiveLoginEntryAttempt("failed");
      reset(); // reset the useOAuth waiting state
      // oauthError is already in the store; the UI below renders it.
    }
  }, [active, finishActiveLoginEntryAttempt, oauthError, reset]);

  useEffect(() => {
    if (active && status === "error") {
      finishActiveLoginEntryAttempt("failed");
    }
  }, [active, finishActiveLoginEntryAttempt, status]);

  // Login failures surface as a global toast: the notice never takes layout inside the
  // login card, which keeps only retry/cancel actions. Each message toasts once; a new
  // login clears the dedupe mark so the same error can toast again.
  useEffect(() => {
    if (!active) {
      return;
    }
    const message = oauthError || (status === "error" ? error : null);
    if (!message || shownLoginErrorRef.current === message) {
      return;
    }
    shownLoginErrorRef.current = message;
    toast(message);
  }, [active, error, oauthError, status]);

  // Root sets user on OAuth callback success; the unified login entry closes itself.
  useEffect(() => {
    if (
      active &&
      shouldCompleteLoginFromExistingUser({
        hasUser: Boolean(user),
        attempt: activeLoginEntryAttemptRef.current,
      })
    ) {
      // A global user may come from another provider; never read a fresh purchase login
      // as success; only the matching provider attempt completes it.
      reset();
      setOAuthError(null);
      void onComplete("oauth");
    }
  }, [active, finishActiveLoginEntryAttempt, onComplete, reset, setOAuthError, user]);

  useEffect(() => {
    if (!active) {
      observedOAuthSuccessSeqRef.current = oauthSuccessSeq;
      return;
    }

    if (oauthSuccessSeq > observedOAuthSuccessSeqRef.current) {
      observedOAuthSuccessSeqRef.current = oauthSuccessSeq;
    } else {
      return;
    }

    if (
      status === "waiting" &&
      shouldCompleteProviderLoginAttempt({
        attempt: activeLoginEntryAttemptRef.current,
        successProvider: lastOAuthSuccessProvider,
      })
    ) {
      // Provider connection reuses the login visuals but never writes the App user;
      // close on Root's success signal, UX unchanged.
      finishActiveLoginEntryAttempt("succeeded");
      reset();
      setOAuthError(null);
      void onComplete("oauth");
    }
  }, [
    active,
    finishActiveLoginEntryAttempt,
    lastOAuthSuccessProvider,
    oauthSuccessSeq,
    onComplete,
    reset,
    setOAuthError,
    status,
  ]);

  const resetApiKeyForm = useCallback(() => {
    setLoginMode("providers");
  }, []);

  const handleCopyLoginLink = useCallback(async () => {
    if (!authorizeUrl || typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
      toast(intl.formatMessage({ id: "login.oauth.copyLinkFailed" }));
      return;
    }

    try {
      await navigator.clipboard.writeText(authorizeUrl);
      toast(intl.formatMessage({ id: "login.oauth.copyLinkSuccess" }));
    } catch {
      toast(intl.formatMessage({ id: "login.oauth.copyLinkFailed" }));
    }
  }, [authorizeUrl, intl]);

  useEffect(() => {
    if (active) {
      wasActiveRef.current = true;
      return;
    }

    if (!wasActiveRef.current) {
      return;
    }
    wasActiveRef.current = false;

    if (status === "waiting") {
      void cancel(pendingProvider ?? undefined);
    }
    finishActiveLoginEntryAttempt("cancelled");
    reset();
    setOAuthError(null);
    clearLoginEntryRequest();
    resetApiKeyForm();
  }, [
    active,
    cancel,
    clearLoginEntryRequest,
    finishActiveLoginEntryAttempt,
    pendingProvider,
    reset,
    resetApiKeyForm,
    setOAuthError,
    status,
  ]);

  return (
    <>
      <LoginPanelHeader
        title={intl.formatMessage({ id: "login.title" })}
        description={intl.formatMessage({ id: "login.description" })}
      >
        {null}
      </LoginPanelHeader>

      {/* idle -> waiting replaces the whole action area, and waiting is shorter than the
          button list; with the page vertically centered the card shrinks first and grows
          again once the authorize link lands, seen as a jolt on click. A min-height on the
          status area keeps the card frame stable across the switch. */}
      <div className="min-h-36 space-y-6">
        {/* Bugfix: after Root writes oauthError an effect resets useOAuth to idle; keying on
            status===idle shows failure and channel list together. While failing, the failure
            block owns the flow (retry/cancel); channels return once the error clears. */}
        {status === "idle" &&
          !oauthError &&
          loginMode === "providers" &&
          mode === "login-entry" && (
          <div className="space-y-4">
            {loadingProviders ? (
              <div className="flex items-center justify-center gap-2 rounded-xl border border-border bg-surface px-4 py-6 text-ui-base text-foreground-subtle">
                <LoaderCircle className="size-4 animate-spin" />
                {intl.formatMessage({ id: "login.oauth.loadingProviders" })}
              </div>
            ) : null}

            {!loadingProviders && !loginProvider ? (
              <Alert
                variant="warning"
                className="flex items-center justify-center gap-2 text-center"
                data-testid={TID_OAUTH_ERROR}
              >
                <TriangleAlertIcon className="size-4" />
                <AlertDescription className="text-center">
                  {intl.formatMessage({ id: "login.oauth.noProviders" })}
                </AlertDescription>
              </Alert>
            ) : null}

            {!loadingProviders ? (
              <div className="flex flex-col items-center">
                <Button
                  variant="default"
                  className="h-11 w-full rounded-lg text-ui-base font-medium"
                  size="lg"
                  data-testid={TID_OAUTH_LOGIN_BUTTON}
                  disabled={!loginProvider}
                  onClick={() => {
                    if (loginProvider) void startTrackedLogin(loginProvider);
                  }}
                >
                  <span className="min-w-0 truncate">
                    {intl.formatMessage({ id: "login.singleLogin.browserButton" })}
                  </span>
                </Button>
                <Button
                  variant="outline"
                  className="mt-2.5 h-10 w-full rounded-lg text-ui-base font-medium"
                  size="lg"
                  data-testid={TID_LOGIN_USE_API_KEY_BUTTON}
                  onClick={() => {
                    setLoginMode("apiKey");
                  }}
                >
                  {intl.formatMessage({ id: "login.useApiKey" })}
                </Button>
                {/* Keep the region switch reachable even when the current region is disabled;
                    never lock the user into an unavailable region. */}
                <div className="mt-4 flex h-7 w-full items-center justify-center">
                  <button
                    type="button"
                    className="rounded-md px-2 text-ui-sm text-foreground-subtle underline-offset-4 transition-colors hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    data-testid={TID_LOGIN_REGION_SWITCH}
                    onClick={() => {
                      const nextRegion = loginRegion === "domestic" ? "global" : "domestic";
                      // After a manual switch the region no longer follows language changes.
                      loginRegionUserSelectedRef.current = true;
                      setLoginRegion(nextRegion);
                      // The region switch couples to the UI language: domestic uses Chinese, global English.
                      setLocalePreference(nextRegion === "domestic" ? "zh-CN" : "en-US");
                    }}
                  >
                    {intl.formatMessage({
                      id:
                        loginRegion === "domestic"
                          ? "login.singleLogin.switchToGlobal"
                          : "login.singleLogin.switchToDomestic",
                    })}
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        )}

        {status === "idle" && loginMode === "apiKey" && mode === "login-entry" ? (
          <LoginApiKeyForm
            onCancel={() => setLoginMode("providers")}
            onSaved={() => {
              resetApiKeyForm();
              return onComplete("apiKey");
            }}
            onSkipped={() => {
              resetApiKeyForm();
              return onComplete("skip");
            }}
          />
        ) : null}

        {/* Startup variant: API-key / custom-provider setup only, no OAuth buttons and no
            Cancel (there is no provider list to return to). Other logins are added later
            from Settings → Model settings, or the user stays unconnected via Skip. */}
        {status === "idle" && !oauthError && mode === "startup" ? (
          <LoginApiKeyForm
            allowCancel={false}
            onSaved={() => {
              resetApiKeyForm();
              return onComplete("apiKey");
            }}
            onSkipped={() => {
              resetApiKeyForm();
              return onComplete("skip");
            }}
          />
        ) : null}

        {status === "waiting" && (
          <div className="flex flex-col">
            <div className="flex h-11 items-center justify-center gap-2 rounded-lg border border-border bg-surface px-2 text-ui-base text-foreground-subtle">
              <LoaderCircle className="size-4 animate-spin" />
              {intl.formatMessage({ id: "login.singleLogin.waiting" })}
            </div>
            <Button
              variant="outline"
              className="mt-2.5 h-10 w-full text-ui-base"
              size="lg"
              data-testid={TID_OAUTH_CANCEL}
              onClick={() => {
                // Cancel inside the OAuth wait aborts the browser grant only,
                // not the page; closing it all forces a full reopen to switch methods.
                finishActiveLoginEntryAttempt("cancelled");
                void cancel(pendingProvider ?? undefined);
              }}
            >
              {intl.formatMessage({ id: "login.oauth.cancel" })}
            </Button>
            {/* Third row is a fixed-height slot: a late authorize link swaps content only,
                never card height or button positions. */}
            <div className="mt-4 flex h-7 items-center justify-center gap-1 text-center text-ui-sm text-foreground-subtle">
              {authorizeUrl ? (
                <>
                  <span>{intl.formatMessage({ id: "login.oauth.browserNotOpened" })}</span>
                  <button
                    type="button"
                    className="font-medium text-brand underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    data-testid={TID_OAUTH_COPY_LOGIN_LINK}
                    onClick={() => void handleCopyLoginLink()}
                  >
                    {intl.formatMessage({ id: "login.oauth.copyLoginLink" })}
                  </button>
                </>
              ) : null}
            </div>
          </div>
        )}

        {(status === "error" || oauthError) && (
          // Error copy moved to the global toast; only failure-state actions remain here,
          // and the test id keeps marking the failure state.
          <div className="space-y-4" data-testid={TID_OAUTH_ERROR}>
            <Button
              className="h-10 w-full text-ui-base"
              size="lg"
              onClick={() => {
                const retryProvider = resolveLoginRetryProvider({
                  pendingProvider,
                  lastAttemptProvider: lastAttemptProviderRef.current,
                  providers: visibleProviders,
                });
                if (!retryProvider) {
                  return;
                }
                // OAuth callback failure fires reset(), clearing pendingProvider.
                // Retry reuses the failed channel, never the providers[0] order (BigModel).
                // startTrackedLogin clears residual store error before firing.
                void startTrackedLogin(retryProvider);
              }}
            >
              {intl.formatMessage({ id: "login.oauth.retry" })}
            </Button>
            <Button
              variant="outline"
              className="h-10 w-full text-ui-base"
              size="lg"
              data-testid={TID_OAUTH_CANCEL}
              onClick={() => {
                // Failure offers more than same-channel retry; switching meant close+reopen,
                // a loop on one failing path. Waiting-cancel semantics: end this failed
                // attempt, return to the channel list, page stays open.
                finishActiveLoginEntryAttempt("cancelled");
                setOAuthError(null);
                void cancel(pendingProvider ?? undefined);
              }}
            >
              {intl.formatMessage({ id: "login.oauth.cancel" })}
            </Button>
          </div>
        )}
      </div>
    </>
  );
}

function LoginPanelHeader({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <header className="flex flex-col items-center gap-4 text-center">
      <LoginPanelLogo />
      <div className="flex flex-col items-center gap-1 text-center">
        <h1 className="text-ui-xl font-semibold tracking-tight">{title}</h1>
        <p className="text-ui-base/relaxed text-foreground-subtle">{description}</p>
      </div>
      {children}
    </header>
  );
}

function LoginPanelLogo() {
  return (
    // The logo shell is fixed-dark; theme borders weigh too heavy in light mode.
    <div
      className="relative flex size-16 items-center justify-center rounded-2xl bg-[linear-gradient(180deg,#000000_0%,#151718_100%)] text-[#ffffff] shadow-lg/20 before:pointer-events-none before:absolute before:inset-0 before:rounded-2xl before:border before:border-[rgba(255,255,255,0.1)]"
      aria-label="ZCode"
      role="img"
    >
      <ZCodeAboutLogo className="h-auto w-10" />
    </div>
  );
}

function getProviderPriority(provider: OAuthProviderMeta): number {
  switch (provider.id) {
    // Windows: the z.ai entry stays topmost.
    // An older BigModel priority pushed a secondary entry first.
    // Display order only; provider config untouched.
    case ZAI_PROVIDER_ID:
      return 0;
    case BIGMODEL_PROVIDER_ID:
      return 1;
    default:
      return 10 + provider.order;
  }
}

export function resolveVisibleLoginProviders(providers: OAuthProviderMeta[]): OAuthProviderMeta[] {
  // Bugfix: ZAI/BigModel share one App-login truth; signed-out shows both entries.
  // The old temporary hide blocked choosing BigModel as the active provider.
  return [...providers].sort((left, right) => {
    return getProviderPriority(left) - getProviderPriority(right);
  });
}

export function resolveSingleLoginProvider(
  providers: OAuthProviderMeta[],
  region: SingleLoginRegion,
): OAuthProviderMeta["id"] | null {
  const providerId = region === "domestic" ? ZAI_CN_PROVIDER_ID : ZAI_PROVIDER_ID;
  return providers.find((provider) => provider.id === providerId && provider.enabled)?.id ?? null;
}

export function resolveLoginRetryProvider({
  pendingProvider,
  lastAttemptProvider,
  providers,
}: {
  pendingProvider: OAuthProviderMeta["id"] | null;
  lastAttemptProvider: OAuthProviderMeta["id"] | null;
  providers: OAuthProviderMeta[];
}): OAuthProviderMeta["id"] | null {
  return pendingProvider ?? lastAttemptProvider ?? providers[0]?.id ?? null;
}
