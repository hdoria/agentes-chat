import type { CallBackground } from "@agenteschat/client/lib/call-backgrounds";

/** A background's cut-out couldn't start on this device (its runtime or model didn't load, or no WebGL). */
export class BackgroundError extends Error {
  constructor(cause: unknown) {
    super("background", { cause });
  }
}

/**
 * Turns my camera on or off. On its first turn-on (`published` false) with a background picked, the cut-out is
 * attached before the camera publishes, so nobody ever sees the room it hides; afterwards it stays on the track across
 * off and on. A cut-out that can't start turns the camera on plain and says so through `failed`.
 */
export async function turnCamera<P>(
  owner: { setCameraEnabled(on: boolean, options?: { processor?: P }): Promise<unknown> },
  on: boolean,
  published: boolean,
  background: CallBackground,
  makeProcessor: (background: Exclude<CallBackground, { kind: "off" }>) => Promise<P>,
  failed: () => void,
): Promise<void> {
  if (!on || published || background.kind === "off") {
    await owner.setCameraEnabled(on);
    return;
  }
  try {
    const processor = await makeProcessor(background).catch((error) => {
      throw new BackgroundError(error);
    });
    await owner.setCameraEnabled(true, { processor });
  } catch (error) {
    // The camera itself refused (blocked, missing, busy): that is the camera's problem, not the background's.
    if (!(error instanceof BackgroundError)) throw error;
    failed();
    await owner.setCameraEnabled(true);
  }
}
