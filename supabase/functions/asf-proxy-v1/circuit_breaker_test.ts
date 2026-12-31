import {
  assertEquals,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import { createUpstreamCircuitBreaker } from "./circuit_breaker.ts";

Deno.test("circuit opens after threshold failures inside the rolling window", () => {
  const circuit = createUpstreamCircuitBreaker({
    failureThreshold: 3,
    failureWindowMs: 20_000,
    cooldownMs: 60_000,
  });

  assertEquals(circuit.recordFailure(1_000).opened, false);
  assertEquals(circuit.recordFailure(5_000).opened, false);
  const transition = circuit.recordFailure(10_000);

  assertEquals(transition.opened, true);
  assertEquals(transition.retryAfterMs, 60_000);
  assertEquals(circuit.acquire(20_000).allowed, false);
});

Deno.test("old failures expire before the next request is counted", () => {
  const circuit = createUpstreamCircuitBreaker({
    failureThreshold: 3,
    failureWindowMs: 20_000,
  });

  circuit.recordFailure(1_000);
  circuit.recordFailure(2_000);
  const transition = circuit.recordFailure(25_000);

  assertEquals(transition.opened, false);
  assertEquals(transition.failuresInWindow, 1);
  assertEquals(circuit.acquire(25_001).allowed, true);
});

Deno.test("only one half-open probe is admitted after cooldown", () => {
  const circuit = createUpstreamCircuitBreaker({
    failureThreshold: 1,
    cooldownMs: 10_000,
  });

  circuit.recordFailure(1_000);
  assertEquals(circuit.acquire(5_000).allowed, false);

  const probe = circuit.acquire(11_000);
  assertEquals(probe.allowed, true);
  if (probe.allowed) assertEquals(probe.probe, true);

  const concurrent = circuit.acquire(11_001);
  assertEquals(concurrent.allowed, false);
  if (!concurrent.allowed) assertEquals(concurrent.state, "half_open");
});

Deno.test("a failed half-open probe reopens with exponential cooldown", () => {
  const circuit = createUpstreamCircuitBreaker({
    failureThreshold: 1,
    cooldownMs: 10_000,
    maxCooldownMs: 30_000,
  });

  circuit.recordFailure(1_000);
  const probe = circuit.acquire(11_000);
  assertEquals(probe.allowed, true);

  const transition = circuit.recordFailure(11_100);
  assertEquals(transition.opened, true);
  assertEquals(transition.retryAfterMs, 20_000);
});

Deno.test("a successful half-open probe closes and resets the circuit", () => {
  const circuit = createUpstreamCircuitBreaker({
    failureThreshold: 1,
    cooldownMs: 10_000,
  });

  circuit.recordFailure(1_000);
  const probe = circuit.acquire(11_000);
  assertEquals(probe.allowed, true);

  circuit.recordSuccess();
  assertEquals(circuit.acquire(11_001).allowed, true);
  assertEquals(circuit.snapshot(11_001).openCycles, 0);
});
