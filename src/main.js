/* -------------------------------- bootstrap ------------------------------ */
const loaderEl = document.getElementById("loader");
loadAll(ASSETS, (done, total) => {
  loaderEl.textContent = `Loading the forest… ${Math.round((done / total) * 100)}%`;
}).then(art => {
  loaderEl.remove();
  const game = new Game(document.getElementById("game"), art);
  window.GAME = game;   // handle for the dev harnesses (tools/probe.html) and console debugging
});
