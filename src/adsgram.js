const ADSGRAM_SDK = "https://sad.adsgram.ai/js/sad.min.js";

export function interstitialBlockId(value) {
  const digits = /^(?:int-)?([1-9]\d*)$/.exec(value?.trim() || "")?.[1];
  return digits ? "int-" + digits : null;
}

function loadAdsgram() {
  if (typeof window.Adsgram?.init === "function") return Promise.resolve(window.Adsgram);
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = ADSGRAM_SDK;
    script.async = true;
    const timer = setTimeout(fail, 12000);
    function fail() {
      clearTimeout(timer);
      script.remove();
      reject(new Error("AdsGram SDK is unavailable"));
    }
    script.onerror = fail;
    script.onload = () => {
      if (typeof window.Adsgram?.init !== "function") return fail();
      clearTimeout(timer);
      resolve(window.Adsgram);
    };
    document.head.append(script);
  });
}

export async function openInterstitial(blockId) {
  const sdk = await loadAdsgram();
  return sdk.init({ blockId });
}
