(function () {
  try {
    var root = document.documentElement;
    var theme = localStorage.getItem('ott.theme');
    if (theme === 'light' || theme === 'dark') root.setAttribute('data-theme', theme);
    if (localStorage.getItem('ott.density') === 'compact') root.setAttribute('data-density', 'compact');
  } catch (error) {
    /* blocked storage: render in the default */
  }
})();
