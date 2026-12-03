// Text for the share pictures (song and artist link previews). The picture
// drawer only has a Latin font built in; for anything else it downloads one,
// and some of those break the whole picture: decorative symbols (♡ ✰ ⋆,
// emoji) can't be downloaded, and scripts with complex joining (Arabic,
// Hebrew, Indian, Thai...) come with font features it can't read ("lookupType
// 5 substFormat 3"). So stars become *, those symbols and scripts are left
// out (the page itself still has them), and Greek, Cyrillic, Chinese,
// Japanese and Korean stay. Never empty: falls back to the given text.
export function ogText(x: string, fallback = ""): string {
  const out = x
    .replace(/[★☆✩-✰✪-❀]/g, "*")
    .replace(/[\p{So}\p{Sm}\p{Sk}\p{Extended_Pictographic}️‍]/gu, (c) => (c.charCodeAt(0) < 128 ? c : ""))
    .replace(/[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Thai}\p{Script=Lao}\p{Script=Tibetan}\p{Script=Myanmar}\p{Script=Khmer}\p{Script=Mongolian}\p{Script=Ethiopic}\p{Script=Georgian}\p{Script=Armenian}]/gu, "")
    .replace(/[\p{Mn}\p{Me}](?<![̀-ͯ])/gu, "")
    .replace(/\s{2,}/g, " ").trim();
  return out || fallback;
}
