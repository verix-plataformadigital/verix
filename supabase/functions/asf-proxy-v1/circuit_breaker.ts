export type CircuitAdmission =
  | { allowed: true; probe: boolean; state: "closed" | "half_open" }
  | { allowed: false; probe: false; state: "open" | "half_open"; retryAfterMs: number };

export type CircuitTransition = {
  opened: boolean;
  state: "closed" | "open";
  retryAfterMs: number;
  failuresInWindow: number;
};

export interface CircuitBreaker {
  acquire(now?: number): CircuitAdmission;
  recordFailure(now?: number): CircuitTransition;
  recordSuccess(): void;
  snapshot(now?: number): {
    state: "closed" | "open" | "half_open";
    retryAfterMs: number;
    failuresInWindow: number;
    openCycles: number;
  };
}

export interface CircuitBreakerOptions {
  failureThreshold?: number;
  failureWindowMs?: number;
  cooldownMs?: number;
  maxCooldownMs?: number;
  clock?: () => number;
}

/**
 * Per-isolate upstream circuit breaker for a fragile external service.
 * It does not retry or reroute the failed request. After a short burst of
 * transport/service failures it pauses new upstream calls and permits one
 * half-open probe after the cooldown. State is intentionally ephemeral:
 * a new Edge isolate starts closed and is independently protected.
 */
export function createUpstreamCircuitBreaker(
  options: CircuitBreakerOptions = {},
): CircuitBreaker {
  const threshold = Math.max(1, Math.floor(options.failureThreshold ?? 3));
  const windowMs = Math.max(1_000, Math.floor(options.failureWindowMs ?? 20_000));
  const baseCooldownMs = Math.max(1_000, Math.floor(options.cooldownMs ?? 60_000));
  const maxCooldownMs = Math.max(baseCooldownMs, Math.floor(options.maxCooldownMs ?? 300_000));
  const clock = options.clock ?? (() => Date.now());

  let failures: number[] = [];
  let openUntil = 0;
  let openCycles = 0;
  let halfOpenProbeInFlight = false;

  function pruneFailures(now: number): void {
    failures = failures.filter((timestamp) => now >= timestamp && now - timestamp < windowMs);
  }

  function currentCooldownMs(): number {
    return Math.min(maxCooldownMs, baseCooldownMs * (2 ** Math.max(0, openCycles - 1)));
  }

  function openCircuit(now: number): CircuitTransition {
    openCycles = Math.min(12, openCycles + 1);
    const cooldown = currentCooldownMs();
    openUntil = now + cooldown;
    halfOpenProbeInFlight = false;
    failures = [];
    return {
      opened: true,
      state: "open",
      retryAfterMs: cooldown,
      failuresInWindow: 0,
    };
  }

  return {
    acquire(now = clock()): CircuitAdmission {
      pruneFailures(now);

      if (openUntil > now) {
        return {
          allowed: false,
          probe: false,
          state: "open",
          retryAfterMs: Math.max(1_000, openUntil - now),
        };
      }

      if (openUntil > 0) {
        if (halfOpenProbeInFlight) {
          return {
            allowed: false,
            probe: false,
            state: "half_open",
            retryAfterMs: 1_500,
          };
        }
        halfOpenProbeInFlight = true;
        return { allowed: true, probe: true, state: "half_open" };
      }

      return { allowed: true, probe: false, state: "closed" };
    },

    recordFailure(now = clock()): CircuitTransition {
      if (halfOpenProbeInFlight) return openCircuit(now);

      pruneFailures(now);
      failures.push(now);
      if (failures.length >= threshold) return openCircuit(now);

      return {
        opened: false,
        state: "closed",
        retryAfterMs: 0,
        failuresInWindow: failures.length,
      };
    },

    recordSuccess(): void {
      failures = [];
      openUntil = 0;
      openCycles = 0;
      halfOpenProbeInFlight = false;
    },

    snapshot(now = clock()) {
      pruneFailures(now);
      if (openUntil > now) {
        return {
          state: "open" as const,
          retryAfterMs: openUntil - now,
          failuresInWindow: failures.length,
          openCycles,
        };
      }
      if (openUntil > 0 && halfOpenProbeInFlight) {
        return {
          state: "half_open" as const,
          retryAfterMs: 1_500,
          failuresInWindow: failures.length,
          openCycles,
        };
      }
      if (openUntil > 0) {
        return {
          state: "half_open" as const,
          retryAfterMs: 0,
          failuresInWindow: failures.length,
          openCycles,
        };
      }
      return {
        state: "closed" as const,
        retryAfterMs: 0,
        failuresInWindow: failures.length,
        openCycles,
      };
    },
  };
}
