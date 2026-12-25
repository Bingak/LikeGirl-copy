(function (window) {
  'use strict';

  function attach(element, options) {
    if (!element || element.__lgMomentumScroll) return element;
    options = options || {};
    var damping = Number(options.damping) || 0.92;
    var minVelocity = Number(options.minVelocity) || 0.02;
    var velocity = 0;
    var frame = 0;
    var touchY = 0;
    var lastY = 0;
    var lastTime = 0;
    var reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    function stop() { if (frame) window.cancelAnimationFrame(frame); frame = 0; }
    function halt() { stop(); velocity = 0; }
    function animate() {
      element.scrollTop += velocity;
      velocity *= damping;
      if (Math.abs(velocity) < minVelocity) { stop(); return; }
      frame = window.requestAnimationFrame(animate);
    }
    // 注意：这里只能停止上一帧的动画，不能把 velocity 清零，
    // 否则 onWheel 里刚累加的滚动速度会被立刻抹掉，表现为「滚轮完全没反应」。
    function start() { stop(); if (!reducedMotion && Math.abs(velocity) >= minVelocity) frame = window.requestAnimationFrame(animate); }
    function onWheel(event) {
      if (reducedMotion) return;
      var delta = event.deltaY;
      if (event.deltaMode === 1) delta *= 16;
      else if (event.deltaMode === 2) delta *= element.clientHeight;
      if ((delta < 0 && element.scrollTop <= 0) || (delta > 0 && element.scrollTop + element.clientHeight >= element.scrollHeight)) return;
      event.preventDefault(); velocity += delta * 0.22; start();
    }
    function onTouchStart(event) { if (event.touches.length) { halt(); touchY = lastY = event.touches[0].clientY; lastTime = Date.now(); } }
    function onTouchMove(event) {
      if (!event.touches.length) return;
      var y = event.touches[0].clientY;
      var delta = lastY - y;
      var now = Date.now();
      element.scrollTop += delta;
      velocity = delta * Math.min(2, 16 / Math.max(1, now - lastTime));
      lastY = y; lastTime = now;
      if ((element.scrollTop <= 0 && delta < 0) || (element.scrollTop + element.clientHeight >= element.scrollHeight && delta > 0)) return;
      event.preventDefault();
    }
    function onTouchEnd() { start(); }
    function onKeyDown(event) {
      var amount = Math.max(40, element.clientHeight * 0.7);
      if (event.key === 'ArrowDown') { element.scrollTop += 40; event.preventDefault(); }
      else if (event.key === 'ArrowUp') { element.scrollTop -= 40; event.preventDefault(); }
      else if (event.key === 'PageDown') { element.scrollTop += amount; event.preventDefault(); }
      else if (event.key === 'PageUp') { element.scrollTop -= amount; event.preventDefault(); }
      else if (event.key === 'Home') { element.scrollTop = 0; event.preventDefault(); }
      else if (event.key === 'End') { element.scrollTop = element.scrollHeight; event.preventDefault(); }
    }
    element.addEventListener('wheel', onWheel, { passive: false });
    element.addEventListener('touchstart', onTouchStart, { passive: true });
    element.addEventListener('touchmove', onTouchMove, { passive: false });
    element.addEventListener('touchend', onTouchEnd, { passive: true });
    element.addEventListener('keydown', onKeyDown);
    // 搜索结果是一条条 appendChild 出来的；早先这里每次都 stop() 并把 scrollTop 归零，
    // 导致列表稍长就永远停在顶部、滚轮刚滚一点又被拉回去。只中断动画，不动滚动位置。
    if (window.MutationObserver) new MutationObserver(function () { halt(); }).observe(element, { childList: true });
    element.__lgMomentumScroll = { stop: stop };
    return element;
  }
  // 折叠/展开后容器尺寸变化，主动中断惯性动画，避免收起时继续滚动。
  // 注意：refresh 必须挂在 IIFE 作用域，早先写在 attach() 内部，
  // 导致下面这行赋值直接 ReferenceError，整个模块加载即失败。
  function refresh(target) { if (target && target.__lgMomentumScroll) target.__lgMomentumScroll.stop(); }
  window.LGMomentumScroll = { attach: attach, refresh: refresh };
})(window);
