// EssayWiz visit counter for the owner's /stats page. Sends only the page path; see api/visit.js.
// The owner's own browser is skipped once it has opened the stats page or signed in as the owner.
(function () {
  try {
    if (localStorage.getItem("ew_owner") === "1" || navigator.webdriver) return;
    var data = JSON.stringify({ p: location.pathname });
    if (navigator.sendBeacon && navigator.sendBeacon("/api/visit", new Blob([data], { type: "application/json" }))) return;
    fetch("/api/visit", { method: "POST", headers: { "content-type": "application/json" }, body: data, keepalive: true }).catch(function () {});
  } catch (e) {}
})();
