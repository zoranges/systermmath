// On browsers with an explicit motion permission, request it during the tap.
export function connectGravityControls() {
  const button = document.getElementById('gravity');
  const message = document.getElementById('gravity-message');
  const touch = matchMedia('(any-pointer: coarse)').matches || navigator.maxTouchPoints > 0;
  let sensor, current, requested = false, timer;

  function explain(text, {temporary = false, openSecureSite = false} = {}) {
    clearTimeout(timer);
    message.textContent = text;
    if (openSecureSite) {
      const link = document.createElement('a');
      link.href = 'https://zoranges.github.io/systermmath/';
      link.textContent = '打开 HTTPS 版';
      message.append(' ', link);
    }
    message.hidden = !text;
    if (temporary) timer = setTimeout(() => { message.hidden = true; }, 10000);
  }

  function update(status) {
    current = status;
    button.hidden = !(['permission', 'requesting', 'denied'].includes(status) ||
      ((touch || requested) && ['listening', 'insecure', 'no-data', 'unavailable'].includes(status)));
    button.disabled = status === 'requesting';
    if (status === 'active') {
      if (requested) explain('重力感应已开启。试着把平板立起来。', {temporary: true});
      requested = false;
    } else if (requested && status === 'requesting') {
      explain('正在请求动作与方向权限…');
    } else if (requested && status === 'listening') {
      explain('正在读取方向数据，请轻轻倾斜设备。');
    } else if (requested && status === 'denied') {
      explain('请在浏览器的网站权限中允许动作与方向访问，然后重试。');
    } else if (requested && status === 'no-data') {
      explain('没有收到方向数据。请在浏览器的网站设置中允许动作与方向或运动传感器。如果是在应用内打开，请在系统浏览器中打开本页。');
    }
  }

  button.addEventListener('click', () => {
    if (current === 'insecure') {
      explain('平板重力感应需要通过 HTTPS 使用。', {openSecureSite: true});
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
