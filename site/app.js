import { draw, position } from './art.js';

const $ = selector => document.querySelector(selector);
const dialog = $('#dialog');
const content = $('#dialog-body');
const avatars = ['🎄', '🦌', '⛄', '🎁', '⭐', '🐻', '🐱', '🦊'];
const avatarNames = ['圣诞树', '麋鹿', '雪人', '礼物', '星星', '小熊', '小猫', '狐狸'];
const themeNames = { tree: '圣诞树', gift: '礼物盒', stars: '星空', mail: '信箱', custom: '定时祝福' };
const demo = {
  title: '我的圣诞树',
  intro: '把想说的话挂在树上。等到圣诞节零点，我再一颗一颗拆开。',
  theme: 'tree',
  accent: '#e7c789',
  background: '#0b1b16',
  opens: Date.parse('2026-12-25T00:00:00+08:00')
};
const roomId = /^\/r\/([a-f0-9]{32})$/.exec(location.pathname)?.[1];
const roomPath = '/api/rooms/' + roomId;
const timeFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
});
let account = '';
let room;
let stamp = 0;
let refreshing;
let artKey = '';
let sceneKey = '';
let lastState = '';
let lastAccount;
let noticeTimer;
let formVersion = 0;

const retryable = new Set(['GET', 'PUT', 'DELETE']);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// 中转通道偶尔会回一个空响应体（502/超时），这里统一兜底：自动重试 + 说人话的错误提示。
async function api(url, method = 'GET', value = {}) {
  for (let attempt = 0; ; attempt++) {
    const options = { method, cache: 'no-store' };
    if (method !== 'GET') {
      options.headers = { 'Content-Type': 'application/json', 'X-Wish-Request': '1' };
      options.body = JSON.stringify(value);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);
    let response;
    try {
      response = await fetch(url, { ...options, signal: controller.signal });
    } catch {
      clearTimeout(timer);
      if (retryable.has(method) && attempt < 2) {
        await sleep(700 * (attempt + 1));
        continue;
      }
      throw new Error('网络连接中断了。写好的内容还在，请再点一次提交。');
    }
    clearTimeout(timer);
    let text = '';
    try { text = await response.text(); } catch { text = ''; }
    let result = null;
    if (text) {
      try { result = JSON.parse(text); } catch { result = null; }
    }
    if (response.ok) return result || {};
    const broken = !result && (response.status >= 500 || response.status === 0);
    if (broken && retryable.has(method) && attempt < 2) {
      await sleep(700 * (attempt + 1));
      continue;
    }
    if (broken) throw new Error('服务正在重连，没收到保存确认。内容没丢，请过几秒再点一次。');
    throw new Error(result?.error || `提交失败（${response.status}），请稍后再试。`);
  }
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(label, action, style = '') {
  const node = element('button', label, 'button ' + style);
  node.type = 'button';
  node.addEventListener('click', () => action());
  return node;
}

function showNotice(message) {
  const node = $('#notice');
  node.textContent = message;
  node.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { node.hidden = true; }, 3500);
}

function openDialog(title) {
  formVersion++;
  $('#dialog-title').textContent = title;
  content.replaceChildren();
  if (!dialog.open) dialog.showModal();
  return content;
}

function attachForm(form, submit) {
  const version = formVersion;
  const error = form.querySelector('.form-error');
  const save = form.querySelector('button[type="submit"]');
  form.addEventListener('submit', async event => {
    event.preventDefault();
    save.disabled = true;
    error.hidden = true;
    try {
      await submit(form.elements, () => version === formVersion && dialog.open);
    } catch (problem) {
      error.textContent = problem.message || '连接暂时中断，请稍后再试。';
      error.hidden = false;
    } finally {
      save.disabled = false;
    }
  });
}

$('#close-dialog').onclick = () => dialog.close();
dialog.addEventListener('close', () => { formVersion++; });

function displayTime(value) {
  const str = timeFormat.format(value);
  return (str.endsWith(':00') ? str.slice(0, -3) : str) + '（北京时间）';
}

function timeInput(value) {
  const parts = Object.fromEntries(timeFormat.formatToParts(value).map(({ type, value }) => [type, value]));
  return [parts.year, parts.month, parts.day].join('-') + 'T' + [parts.hour, parts.minute, parts.second].join(':');
}

function renderNav() {
  if (lastAccount === account) return;
  lastAccount = account;
  const nav = $('#nav');
  if (!account) {
    nav.replaceChildren(button('登录 / 注册', () => auth()));
    return;
  }
  nav.replaceChildren(
    element('small', account),
    button('我的活动', dashboard),
    button('退出', async () => {
      try {
        await api('/api/logout', 'POST');
        account = '';
        if (dialog.open) dialog.close();
        await reload(true);
      } catch (error) {
        showNotice(error.message);
      }
    })
  );
}

function auth(onSuccess, register = false) {
  const panel = openDialog(register ? '注册账号' : '登录');
  const form = element('form');
  form.innerHTML = `
    <label>账号<input name="name" required minlength="3" maxlength="24" autocomplete="username"></label>
    <label>密码<input type="password" name="password" required minlength="8" maxlength="128"></label>
    <p class="form-error" role="alert" hidden></p><button class="button primary" type="submit"></button>
  `;
  form.elements.password.autocomplete = register ? 'new-password' : 'current-password';
  form.querySelector('[type="submit"]').textContent = register ? '注册并登录' : '登录';
  panel.append(form, button(register ? '已有账号，去登录' : '第一次来，注册账号',
    () => auth(onSuccess, !register), 'full'));
  form.elements.name.focus();
  attachForm(form, async (values, current) => {
    const result = await api(register ? '/api/register' : '/api/login', 'POST', {
      name: values.name.value, password: values.password.value
    });
    account = result.name;
    await reload(true);
    if (current()) {
      if (onSuccess) onSuccess();
      else dialog.close();
    }
  });
}

function whenSignedIn(action) {
  if (account) action();
  else auth(action);
}

function settings(editing = false) {
  const previous = editing ? room : demo;
  const panel = openDialog(editing ? '编辑活动' : '创建定时祝福');
  panel.append($('#settings-template').content.cloneNode(true));
  const form = $('#settings');
  const fields = form.elements;
  for (const name of ['title', 'intro', 'theme', 'accent', 'background']) fields[name].value = previous[name];
  fields.opens.value = timeInput(editing || demo.opens > Date.now() ? previous.opens : Date.now() + 86400000);
  fields.opens.disabled = Boolean(editing && room.opened);
  function showUpload() {
    $('#image-field').hidden = fields.theme.value !== 'custom';
    fields.image.required = fields.theme.value === 'custom' && !previous.image;
  }
  showUpload();
  fields.theme.onchange = showUpload;
  attachForm(form, async (values, current) => {
    const payload = Object.fromEntries(['title', 'intro', 'theme', 'accent', 'background']
      .map(name => [name, values[name].value]));
    payload.opens = fields.opens.disabled ? previous.opens : Date.parse(values.opens.value + '+08:00');
    const file = values.image.files[0];
    if (payload.theme === 'custom' && file) {
      if (file.size > 2 * 1024 * 1024) throw new Error('主图最大为 2 MB。');
      payload.image = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('无法读取图片。'));
        reader.readAsDataURL(file);
      });
    }
    const saved = editing ? await api(roomPath, 'PUT', payload) : await api('/api/rooms', 'POST', payload);
    if (!editing) {
      location.assign('/r/' + saved.id);
      return;
    }
    if (current()) dialog.close();
    artKey = '';
    await reload(true);
    showNotice('活动设置已保存。');
  });
}

async function dashboard() {
  const panel = openDialog('活动记录');
  const version = formVersion;
  panel.append(element('p', '正在读取活动…', 'dialog-note'));
  try {
    const { rooms, joined, now } = await api('/api/rooms');
    if (version !== formVersion || !dialog.open) return;
    panel.replaceChildren();
    for (const [label, items, empty] of [
      ['我创建的', rooms, '还没有创建活动。'],
      ['我参加的', joined, '提交祝福后，活动会出现在这里。']
    ]) {
      const section = element('section', '', 'history-section');
      const heading = element('h3', label);
      section.append(heading);
      for (const item of items) {
        const link = element('a', '', 'button history-item');
        link.href = '/r/' + item.id;
        const details = element('span', '', 'history-details');
        details.append(element('span', item.title), element('small', displayTime(item.opens)));
        link.append(details, element('small', item.opens <= now ? '已开放' : '等待开放', 'history-status'));
        section.append(link);
      }
      if (!items.length) section.append(element('p', empty, 'dialog-note'));
      panel.append(section);
    }
    panel.append(button('创建新活动', () => settings(), 'primary full'));
  } catch (error) {
    if (version === formVersion) panel.replaceChildren(element('p', error.message, 'form-error'));
  }
}

async function share() {
  const link = location.origin + location.pathname;
  if (navigator.share) {
    try {
      await navigator.share({ title: room?.title || '冬日心愿', text: '来写下你的祝福', url: link });
      return;
    } catch (error) {
      if (error.name === 'AbortError') return;
    }
  }
  try {
    await navigator.clipboard.writeText(link);
    showNotice('邀请链接已复制。');
  } catch {
    const panel = openDialog('邀请朋友');
    const label = element('label', '复制这条活动链接');
    const input = element('input');
    input.readOnly = true;
    input.value = link;
    label.append(input);
    panel.append(label);
    input.select();
  }
}

function readDraft() {
  try { return JSON.parse(localStorage.getItem('wish-draft:' + roomId) || 'null'); } catch { return null; }
}

function writeDraft(value) {
  try {
    if (value) localStorage.setItem('wish-draft:' + roomId, JSON.stringify(value));
    else localStorage.removeItem('wish-draft:' + roomId);
  } catch {}
}

function writeWish() {
  if (room.opened) return showNotice('留言时间已截止。');
  const panel = openDialog(room.mine ? '修改我的祝福' : '写下祝福');
  const form = element('form');
  form.innerHTML = `
    <div><p id="avatar-label">选择头像</p><div class="avatars" role="group" aria-labelledby="avatar-label"></div></div>
    <label>昵称<input name="nickname" required maxlength="24" autocomplete="nickname"></label>
    <label>祝福<textarea name="body" required maxlength="500" rows="5" placeholder="有什么话想留到那一天？"></textarea></label>
    <p class="form-error" role="alert" hidden></p>
    <button class="button primary" type="submit">保存祝福</button>
  `;
  const draft = readDraft();
  let avatar = [draft?.avatar, room.mine?.avatar, 0].find(index => Number.isInteger(index) && index >= 0 && index <= 7);
  const options = form.querySelector('.avatars');
  avatars.forEach((icon, index) => {
    const choice = element('button', icon, 'avatar');
    choice.type = 'button';
    choice.setAttribute('aria-label', avatarNames[index]);
    choice.setAttribute('aria-pressed', String(avatar === index));
    choice.onclick = () => {
      avatar = index;
      for (const item of options.children) item.setAttribute('aria-pressed', String(item === choice));
    };
    options.append(choice);
  });
  form.elements.nickname.value = draft?.nickname || room.mine?.nickname || '';
  form.elements.body.value = draft?.body || room.mine?.body || '';
  panel.append(form);
  attachForm(form, async (values, current) => {
    const wish = { avatar, nickname: values.nickname.value, body: values.body.value };
    try {
      await api(roomPath + '/wish', 'PUT', wish);
    } catch (error) {
      writeDraft(wish);
      throw new Error(error.message + '（内容已暂存，下次打开可继续。）');
    }
    writeDraft(null);
    if (current()) dialog.close();
    await reload(true);
    showNotice('祝福已保存。');
  });
}

function showWish(wish) {
  const panel = openDialog(avatars[wish.avatar] + ' ' + wish.nickname);
  panel.append(element('p', wish.body, 'wish-body'), button('查看所有祝福', showWishes, 'full'));
}

function showWishes(wishes = room.wishes || []) {
  const panel = openDialog('收到的祝福');
  for (const wish of wishes) {
    const row = element('div', '', 'wish-row');
    row.append(button(avatars[wish.avatar] + ' ' + wish.nickname, () => showWish(wish)));
    panel.append(row);
  }
  if (!wishes.length) panel.append(element('p', '这场活动还没有收到祝福。', 'dialog-note'));
}

function updateClock() {
  if (!room) return;
  const remaining = room.opens - room.now - (performance.now() - stamp);
  let seconds = Math.max(0, Math.ceil(remaining / 1000));
  for (const [name, unit] of [['days', 86400], ['hours', 3600], ['minutes', 60], ['seconds', 1]]) {
    const value = String(Math.floor(seconds / unit)).padStart(2, '0');
    if ($('#' + name).textContent !== value) $('#' + name).textContent = value;
    seconds %= unit;
  }
  if (roomId && !room.opened && remaining <= 0 && !refreshing && remaining > -2000) {
    reload().catch(() => {});
  }
}

function render() {
  const art = JSON.stringify([room.theme, room.accent, room.background, room.image]);
  if (art !== artKey) {
    artKey = art;
    document.body.style.setProperty('--page', room.background);
    document.body.style.setProperty('--accent', room.accent);
    draw($('#art'), room.theme, room.accent);
    const image = $('#custom-art');
    image.hidden = room.theme !== 'custom' || !room.image;
    if (!image.hidden) image.src = room.image;
  }
  const marks = room.marks;
  const scene = JSON.stringify([room.theme, marks, room.wishes, room.opened]);
  if (scene !== sceneKey) {
    sceneKey = scene;
    const ornaments = $('#marks');
    ornaments.replaceChildren();
    const colors = ['#dfb169', '#b9604f', '#8aa886', '#e2c581'];
    const byId = new Map(room.wishes?.map(wish => [wish.id, wish]));
    const groups = Array.from({ length: Math.min(18, marks.length) }, () => []);
    marks.forEach((mark, index) => groups[index % groups.length].push(mark.id));
    groups.forEach((ids, index) => {
      const wishes = ids.map(id => byId.get(id)).filter(Boolean);
      const [wish] = wishes;
      const node = element(wish ? 'button' : 'span', ids.length > 1 ? String(ids.length) : '', 'ornament');
      if (wish) {
        node.setAttribute('aria-label', wishes.length > 1 ? '查看 ' + wishes.length + ' 份祝福' : '查看 ' + wish.nickname + ' 的祝福');
        node.onclick = () => wishes.length > 1 ? showWishes(wishes) : showWish(wish);
      } else node.setAttribute('aria-hidden', 'true');
      const [x, y] = position(index, room.theme);
      node.style.left = x + '%';
      node.style.top = y + '%';
      node.style.setProperty('--bauble', colors[index % colors.length]);
      ornaments.append(node);
    });
    $('#mark-count').textContent = roomId ? marks.length + ' 份祝福' : '圣诞树主题预览';
  }
  const state = JSON.stringify([account, room.title, room.intro, room.theme, room.opens, room.owner, room.opened, room.mine]);
  if (state !== lastState) {
    lastState = state;
    document.title = room.title + ' · 冬日心愿';
    $('#occasion').textContent = themeNames[room.theme];
    $('#room-title').textContent = room.title;
    $('#intro').textContent = room.intro;
    $('#intro').hidden = !room.intro;
    $('#count-label').textContent = room.opened ? '祝福已开放' : '距离祝福开放';
    $('#clock').hidden = room.opened;
    $('#opens').textContent = displayTime(room.opens);
    const actions = $('#actions');
    actions.replaceChildren();
    let note = '';
    if (!roomId) {
      actions.append(button('✦ 创建定时祝福', () => whenSignedIn(() => settings()), 'primary'));
      note = '选一个主题，设好时间，把活动链接分享给朋友。';
    } else if (room.owner) {
      if (room.opened) actions.append(button('查看收到的祝福', showWishes, 'primary'));
      else actions.append(button('复制邀请链接', share, 'primary'));
      actions.append(button('编辑活动', () => settings(true)));
      note = room.opened ? '点开挂饰，也可以查看对应的祝福。' : '开放前，只有留言者能查看和修改自己的祝福。';
    } else if (room.opened) {
      note = '留言已截止。创建者可以拆开祝福。';
    } else {
      actions.append(button(room.mine ? '修改我的祝福' : '✦ 写下祝福', writeWish, 'primary'));
      actions.append(button('复制邀请链接', share));
      note = account ? '你可以在开放前修改自己的祝福。' : '无需登录。开放前可用同一浏览器修改祝福。';
    }
    $('#context').textContent = note;
  }
  $('#layout').setAttribute('aria-busy', 'false');
  updateClock();
}

function reload(afterChange = false) {
  if (refreshing) return afterChange ? refreshing.catch(() => {}).then(() => reload(true)) : refreshing;
  refreshing = (async () => {
    room = roomId ? await api(roomPath) : {
      ...demo, now: Date.now(), opened: Date.now() >= demo.opens, marks: []
    };
    stamp = performance.now();
    $('#problem').hidden = true;
    $('#layout').hidden = false;
    renderNav();
    render();
  })().finally(() => { refreshing = null; });
  return refreshing;
}

try {
  account = (await api('/api/me')).name;
  await reload();
} catch (error) {
  $('#problem').textContent = error.message || '页面加载失败，请刷新重试。';
  $('#problem').hidden = false;
  $('#layout').hidden = true;
}
setInterval(updateClock, 250);
if (roomId) {
  setInterval(() => { if (!document.hidden) reload().catch(() => {}); }, 5000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) reload().catch(() => {});
  });
}
