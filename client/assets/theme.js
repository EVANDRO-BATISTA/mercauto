(() => {
  const darkText = "#172923";
  const white = "#ffffff";

  function toRgb(hex) {
    return hex.slice(1).match(/.{2}/g).map((part) => Number.parseInt(part, 16));
  }

  function toHex(rgb) {
    return `#${rgb.map((channel) => Math.round(channel).toString(16).padStart(2, "0")).join("")}`;
  }

  function luminance(hex) {
    const channels = toRgb(hex).map((channel) => {
      const value = channel / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  }

  function contrast(first, second) {
    const values = [luminance(first), luminance(second)].sort((a, b) => b - a);
    return (values[0] + 0.05) / (values[1] + 0.05);
  }

  function mixWithWhite(hex, amount) {
    return toHex(toRgb(hex).map((channel) => channel * (1 - amount) + 255 * amount));
  }

  function accessibleTextColor(hex) {
    if (contrast(hex, white) >= 4.5) return hex;
    let candidate = toRgb(hex);
    for (let step = 0; step < 100; step += 1) {
      candidate = candidate.map((channel) => channel * 0.92);
      const shade = toHex(candidate);
      if (contrast(shade, white) >= 4.5) return shade;
    }
    return "#153a32";
  }

  function applyTheme(color) {
    if (typeof color !== "string" || !/^#[0-9a-f]{6}$/i.test(color)) return;
    const primary = color.toLowerCase();
    const lightBackground = contrast(primary, white) < contrast(primary, darkText);
    const contrastColor = lightBackground ? darkText : white;
    const hoverColor = lightBackground
      ? mixWithWhite(primary, 0.12)
      : toHex(toRgb(primary).map((channel) => channel * 0.82));
    const root = document.documentElement;
    root.style.setProperty("--green", primary);
    root.style.setProperty("--green-2", hoverColor);
    root.style.setProperty("--green-text", accessibleTextColor(primary));
    root.style.setProperty("--on-green", contrastColor);
    root.style.setProperty("--on-green-muted", lightBackground ? "rgba(23, 41, 35, .76)" : "rgba(255, 255, 255, .78)");
    root.style.setProperty("--mint", mixWithWhite(primary, 0.9));
    document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => { meta.content = primary; });
  }

  window.mecautoApplyTheme = applyTheme;
  fetch("/api/store/theme", { cache: "no-store" })
    .then((response) => {
      if (!response.ok) throw new Error("Não foi possível carregar a cor da aplicação.");
      return response.json();
    })
    .then((settings) => applyTheme(settings.primary_color))
    .catch((error) => console.error("Falha ao carregar o tema MECAUTO:", error));
})();
