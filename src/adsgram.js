const ADSGRAM_SDK = "https://sad.adsgram.ai/js/sad.min.js";
let loadingSdk = null;

export function interstitialBlockId(value) {
  const digits = /^(?:int-)?([1-9]\d*)$/.exec(value?.trim() || "")?.[1];
  return digits ? "int-" + digits : null;
}

export function loadAdsgram() {
  if (typeof window.Adsgram?.init === "function") return Promise.resolve(window.Adsgram);
  if (loadingSdk) return loadingSdk;
  loadingSdk = new Promise((resolve, reject) => {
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
  }).finally(() => { loadingSdk = null; });
  return loadingSdk;
}

export async function openAdsgram(blockId) {
  const sdk = await loadAdsgram();
  return sdk.init({ blockId });
}
