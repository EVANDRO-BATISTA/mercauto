const installButton = document.querySelector("#install-app");
const secureAppLink = document.querySelector("#secure-app-link");
let installPrompt;

if (secureAppLink && window.location.protocol === "http:" && !["localhost", "127.0.0.1"].includes(window.location.hostname)) {
  const secureUrl = new URL(window.location.href);
  secureUrl.protocol = "https:";
  secureUrl.port = "3443";
  secureUrl.pathname = "/";
  secureUrl.search = "";
  secureUrl.hash = "";
  secureAppLink.href = secureUrl.toString();
  secureAppLink.hidden = false;
}

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installPrompt = event;
  if (installButton) installButton.hidden = false;
});

installButton?.addEventListener("click", async () => {
  if (!installPrompt) return;
  await installPrompt.prompt();
  installPrompt = null;
  installButton.hidden = true;
});

window.addEventListener("appinstalled", () => {
  if (installButton) installButton.hidden = true;
});

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/service-worker.js").catch((error) => {
    console.error("Não foi possível registrar o service worker do MECAUTO:", error);
  });
}
