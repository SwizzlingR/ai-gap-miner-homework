
(function () {
  var ids = ['summaryCard', 'gapsCard', 'topicsCard', 'failCard'];
  var tabs = Array.from(document.querySelectorAll('[data-result-panel]'));
  function selectResult(id, focus) {
    ids.forEach(function (panel) {
      var on = panel === id;
      document.getElementById(panel).hidden = !on;
      var tab = document.getElementById('result-tab-' + panel);
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
      if (on && focus) tab.focus();
    });
  }
  tabs.forEach(function (tab, index) {
    tab.addEventListener('click', function () { selectResult(tab.dataset.resultPanel); });
    tab.addEventListener('keydown', function (event) {
      var next = event.key === 'ArrowRight' ? (index + 1) % 4 : event.key === 'ArrowLeft' ? (index + 3) % 4 : event.key === 'Home' ? 0 : event.key === 'End' ? 3 : -1;
      if (next >= 0) { event.preventDefault(); selectResult(ids[next], true); }
    });
  });
  // New analysis and historical reports replace the statistics; start each at the overview.
  new MutationObserver(function () { selectResult('summaryCard'); }).observe(document.getElementById('statGrid'), { childList: true });
  selectResult('summaryCard');
})();
