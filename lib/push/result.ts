/** What a sender tells the drain about one send. Server only. */
export type SendResult =
  | { kind: "ok"; apnsHost?: "production" | "sandbox" }
  /** The provider says the token is gone: delete the device. */
  | { kind: "dead" }
  /** The token is probably wrong; count a failure on the device, delete at 3. */
  | { kind: "token_fault"; reason: string }
  /** Provider trouble or a timeout: try again later, with backoff. */
  | { kind: "retry"; reason: string }
  /** The provider refuses our key even after a new token: pause the platform. */
  | { kind: "auth"; reason: string }
  /** Our request is wrong or the answer is final: no retry. */
  | { kind: "fail"; reason: string; alert?: boolean };

export type PushDevice = { platform: "ios" | "android"; token: string; apnsHost: "production" | "sandbox" };
