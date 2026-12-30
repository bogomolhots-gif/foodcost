// A link opens a review only. Never read credentials, change the shelf or pick
// a venue from a URL. An unsupported or ambiguous link falls back to normal launch.
export function readRecipeLink(location, telegram) {
  const sources = [new URLSearchParams(location.search),new URLSearchParams(location.hash.slice(1))];
  const codes = [telegram?.initDataUnsafe?.start_param,
    ...sources.flatMap(s=>[...s.getAll("tgWebAppStartParam"),...s.getAll("startapp")])].filter(Boolean);
  if (new Set(codes).size!==1 || typeof codes[0]!=="string" || codes[0].length>512 ||
      !/^cost1_[a-zA-Z0-9_-]+$/.test(codes[0])) return "";
  try {
    const binary = atob(codes[0].slice(6).replaceAll("-","+").replaceAll("_","/"));
    const rows = JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Uint8Array.from(binary,c=>c.charCodeAt(0))));
    if (!Array.isArray(rows) || !rows.length || rows.length>6) return "";
    const lines=[];
    let sum=0;
    for (const row of rows) {
      if (!Array.isArray(row) || row.length!==4 || !Number.isSafeInteger(row[3]) || row[3]<=0 ||
          row.slice(0,3).some(s=>typeof s!=="string" || s.length>120 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(s)) || !row[0].trim()) return "";
      sum+=row[3];
      if (sum>10000) return "";
      lines.push(row.slice(0,3).filter(Boolean).join(" · ")+" — "+(row[3]/10)+" г");
    }
    return ["Общий вес "+(sum/10)+" г",...lines].join("\n");
  } catch { return ""; }
}
