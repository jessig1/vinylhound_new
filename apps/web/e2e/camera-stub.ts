import type { Page } from "@playwright/test";

export type LiveCameraHarness = {
  frame: number;
  getUserMediaCalls: number;
  stoppedTracks: number;
  delayEncoding: boolean;
  submissions: number;
};

declare global {
  interface Window {
    liveCameraHarness: LiveCameraHarness;
  }
}

/**
 * Stubs getUserMedia and canvas frame capture so the live camera -- now the
 * only capture method on /scan -- can be driven deterministically in tests.
 * `changeFrame(page, N)` selects a synthetic scene; frame 1 is a clean,
 * capturable cover. Shared by scan-flow.e2e.ts (which exercises the
 * upload/submit/retry pipeline through the camera) and live-camera.e2e.ts
 * (which exercises the camera UI itself).
 */
export async function installLiveCameraStub(
  page: Page,
  workerUnavailable = false,
  timerFallback = false,
) {
  await page.addInitScript(
    ({ workerUnavailable, timerFallback }) => {
      const harness = {
        frame: 0,
        getUserMediaCalls: 0,
        stoppedTracks: 0,
        delayEncoding: false,
        submissions: 0,
      };
      Object.defineProperty(window, "liveCameraHarness", { value: harness });
      if (workerUnavailable)
        Object.defineProperty(window, "Worker", { value: undefined });
      Object.defineProperties(HTMLMediaElement.prototype, {
        readyState: { configurable: true, get: () => 4 },
        play: { configurable: true, value: async () => undefined },
        srcObject: {
          configurable: true,
          get: () => null,
          set: () => undefined,
        },
      });
      Object.defineProperties(HTMLVideoElement.prototype, {
        videoWidth: { configurable: true, get: () => 512 },
        videoHeight: { configurable: true, get: () => 512 },
        requestVideoFrameCallback: {
          configurable: true,
          value: (callback: (now: number) => void) =>
            setTimeout(() => callback(performance.now()), 30),
        },
        cancelVideoFrameCallback: {
          configurable: true,
          value: (id: number) => clearTimeout(id),
        },
      });
      if (timerFallback)
        Object.defineProperty(
          HTMLVideoElement.prototype,
          "requestVideoFrameCallback",
          { value: undefined },
        );
      const draw = CanvasRenderingContext2D.prototype.drawImage;
      CanvasRenderingContext2D.prototype.drawImage = function (
        this: CanvasRenderingContext2D,
        ...args: Parameters<typeof draw>
      ) {
        if (!(args[0] instanceof HTMLVideoElement))
          return draw.apply(this, args);
        const { width, height } = this.canvas;
        const data = this.createImageData(width, height);
        for (let y = 0; y < height; y++)
          for (let x = 0; x < width; x++) {
            const bounds =
              harness.frame === 3
                ? [0.4, 0.4, 0.6, 0.6]
                : harness.frame === 4
                  ? [0, 0.2, 0.6, 0.8]
                  : [0.25, 0.25, 0.75, 0.75];
            const inside =
              harness.frame > 0 &&
              x >= width * bounds[0] &&
              x <= width * bounds[2] &&
              y >= height * bounds[1] &&
              y <= height * bounds[3];
            const art =
              harness.frame === 1
                ? (x * 13 + y * 7) % 60
                : (x * 7 + y * 13) % 60;
            const coarse = (harness.frame === 1 ? x : y) < width / 2 ? 50 : 0;
            const value =
              harness.frame === 5
                ? inside
                  ? 112 + ((x * 13 + y * 7) % 6)
                  : 100
                : inside
                  ? 110 + art + coarse
                  : 15;
            const i = (y * width + x) * 4;
            data.data[i] = data.data[i + 1] = data.data[i + 2] = value;
            data.data[i + 3] = 255;
          }
        this.putImageData(data, 0, 0);
      } as typeof draw;
      const toBlob = HTMLCanvasElement.prototype.toBlob;
      HTMLCanvasElement.prototype.toBlob = function (callback, type, quality) {
        toBlob.call(
          this,
          (blob) => {
            if (harness.delayEncoding) setTimeout(() => callback(blob), 800);
            else callback(blob);
          },
          type,
          quality,
        );
      };
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: {
          getUserMedia: async () => {
            harness.getUserMediaCalls++;
            const track = {
              addEventListener: () => undefined,
              stop: () => harness.stoppedTracks++,
            };
            return {
              addEventListener: () => undefined,
              getTracks: () => [track],
              getVideoTracks: () => [track],
            };
          },
        },
      });
    },
    { workerUnavailable, timerFallback },
  );
  page.on("response", (response) => {
    if (
      /\/api\/v1\/scans\/[^/]+\/submit$/.test(response.url()) &&
      response.ok()
    ) {
      void page
        .evaluate(() => window.liveCameraHarness.submissions++)
        .catch(() => {});
    }
  });
}

export async function changeFrame(page: Page, frame: number) {
  await page.evaluate((frame) => {
    window.liveCameraHarness.frame = frame;
  }, frame);
}

export async function backgroundPage(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

export const submissions = (page: Page) =>
  page.evaluate(() => window.liveCameraHarness.submissions);

/** Presses the manual shutter once a clean cover frame is in view. */
export async function captureOnePhoto(page: Page) {
  await changeFrame(page, 1);
  await page
    .getByRole("button", { name: "Capture photo", exact: true })
    .click();
}
