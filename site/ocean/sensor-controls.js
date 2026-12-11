// On browsers with an explicit motion permission, request it during the tap.
export function connectGravityControls() {
  const button = document.getElementById('gravity');
  const message = document.getElementById('gravity-message');
  const touch = matchMedia('(any-pointer: coarse)').matches || navigator.maxTouchPoints > 0;
  let sensor, current, requested = false, timer;

  function explain(text) {
    clearTimeout(timer);
    message.textContent = text;
    message.hidden = !text;
    if (text) timer = setTimeout(() => { message.hidden = true; }, 10000);
  }

  function update(status) {
    current = status;
    button.hidden = !(['permission', 'denied'].includes(status) ||
      (touch && ['insecure', 'no-data', 'unavailable'].includes(status)));
    if (status === 'active') {
      if (requested) explain('重力感应已开启。试着把平板立起来。');
      requested = false;
    } else if (requested && status === 'denied') {
      explain('请在浏览器的网站权限中允许动作与方向访问，然后重试。');
    } else if (requested && status === 'no-data') {
      explain('没有收到方向数据。请检查系统和浏览器的动作感应权限。');
    }
  }

  button.addEventListener('click', () => {
    if (current === 'insecure') {
      explain('平板重力感应需要通过 HTTPS 打开本页。');
    } else if (current === 'unavailable') {
      explain('当前浏览器没有提供方向数据。请使用平板上的 Safari 或 Chrome。');
    } else if (sensor) {
      requested = true;
      explain('');
      void sensor.request().catch(() => explain('未能访问方向感应器，请检查浏览器权限。'));
    }
  });
  return {update, bind(device) { sensor = device; }};
}
