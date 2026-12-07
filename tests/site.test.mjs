import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const script = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].at(-1)[1];
const token = 'a'.repeat(48);
const photoURL = 'https://example.com/photo.jpg';
const tick = () => new Promise(resolve => setTimeout(resolve, 10));

async function page(t, { invited = true, blockedStorage = false, localMemories } = {}) {
    const window = new Window({ url: `https://family.example/${invited ? `#invitation=${token}` : ''}`, settings: {
        // Evaluate only the repository script; never load external page scripts in tests.
        disableJavaScriptFileLoading: true, disableCSSFileLoading: true, enableJavaScriptEvaluation: true, suppressInsecureJavaScriptEnvironmentWarning: true,
    } });
    t.after(() => window.happyDOM.abort());
    const server = { blessings: [], photos: [], failRead: false, failWrite: false, calls: [] };
    const originalStorage = window.localStorage;
    if (localMemories) originalStorage.setItem('nakache_hanukkah_memories_v2', JSON.stringify(localMemories));
    if (blockedStorage) Object.defineProperty(window, 'localStorage', { get() { throw new Error('Storage blocked'); } });
    window.fetch = async (_url, options) => {
        const body = JSON.parse(options.body);
        server.calls.push(body);
        const { operation, payload, owner_key } = body;
        if (body.invite !== token) return { ok: false, status: 403, json: async () => ({ code: 'PT403' }) };
        if ((operation === 'read' && server.failRead) || (operation !== 'read' && server.failWrite)) throw new Error('Offline');
        if (operation === 'read') return { ok: true, json: async () => ({
            revision: JSON.stringify([server.photos.map(p => p.id), server.blessings.map(p => p.id)]),
            photos: server.photos.map(item => ({ ...item, owned: item.owner === owner_key })),
            blessings: server.blessings.map(item => ({ ...item, owned: item.owner === owner_key })),
        }) };
        const rows = server[payload.collection];
        if (operation === 'add' && !rows.some(item => item.id === payload.id)) rows.unshift({ ...payload, owner: owner_key, created: new Date().toISOString() });
        if (operation === 'remove') {
            const index = rows.findIndex(item => item.id === payload.id && (payload.collection === 'photos' || item.owner === owner_key));
            if (index < 0) return { ok: false, status: 404, json: async () => ({ code: 'PT404' }) };
            rows.splice(index, 1);
        }
        return { ok: true, json: async () => ({ saved: true }) };
    };
    window.confirm = () => true;
    window.document.write(html.replace(/<script(?:\s[^>]*)?>[\s\S]*?<\/script>/g, ''));
    window.eval(script);
    await tick();
    return { window, server, storage: originalStorage, id: id => window.document.getElementById(id), run: code => window.eval(code) };
}

test('a visitor sees actions and can unlock the family space with the invitation form', async t => {
    const { window, id } = await page(t, { invited: false });
    assert.equal(id('home-family-actions').hidden, false);
    id('home-add-photo').click();
    assert.equal(window.document.activeElement, id('family-invitation'));
    id('family-invitation').value = 'https://family.example/';
    id('family-access').dispatchEvent(new window.Event('submit', { cancelable: true }));
    await tick();
    assert.equal(id('blessing-form').hidden, true);
    id('family-invitation').value = `https://family.example/?famille=1#invitation=${token}`;
    id('family-access').dispatchEvent(new window.Event('submit', { cancelable: true }));
    await tick();
    assert.equal(id('blessing-form').hidden, false);
    assert.equal(id('family-access').hidden, true);
});

test('the original invitation stays in the address and copied links include it', async t => {
    const { window, id, storage } = await page(t);
    assert.equal(window.location.hash, `#invitation=${token}`);
    assert.equal(storage.getItem('nakache_family_invitation_v1'), token);
    let copied;
    Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: async value => { copied = value; } } });
    id('family-share').click(); await tick();
    assert.equal(new URL(copied).hash, `#invitation=${token}`);
    assert.equal(new URL(copied).search, '?famille=1');
});

test('storage being blocked does not discard the incoming invitation', async t => {
    const { id, server } = await page(t, { blockedStorage: true });
    assert.equal(id('blessing-form').hidden, false);
    assert.match(id('family-status').textContent, /ne conserve pas ton identité/);
    assert.ok(server.calls[0].owner_key.match(/^[a-f0-9]{48}$/));
});

test('all nights, candle toggles and persisted candle state work', async t => {
    const { id, storage } = await page(t);
    const nights = [...id('night-buttons').children];
    for (let night = 1; night <= 8; night++) {
        nights[night - 1].click();
        assert.equal(id('menorah-candles').querySelectorAll('[aria-pressed="true"]').length, night + 1);
    }
    id('menorah-candles').firstElementChild.click();
    assert.equal(JSON.parse(storage.getItem('nakache_hanukkah_candles_v1')).filter(Boolean).length, 8);
});

test('a blessing can be published with its selected icon and removed by its author', async t => {
    const { window, id, server } = await page(t);
    id('author-name').value = 'Test'; id('blessing-text').value = 'Bonne fête';
    id('icon-selector').querySelector('[data-icon="❤️"]').click();
    id('blessing-form').dispatchEvent(new window.Event('submit', { cancelable: true })); await tick();
    assert.equal(server.blessings.length, 1); assert.equal(server.blessings[0].icon, '❤️');
    assert.equal(id('blessing-text').value, ''); assert.equal(id('blessing-published').hidden, false);
    id('blessings-wall').querySelector('button').click(); await tick();
    assert.equal(server.blessings.length, 0);
});

test('write errors retain a blessing draft and a successful write survives a failed refresh', async t => {
    const { window, server, id } = await page(t);
    id('author-name').value = 'Test'; id('blessing-text').value = 'Draft'; server.failWrite = true;
    id('blessing-form').dispatchEvent(new window.Event('submit', { cancelable: true })); await tick();
    assert.equal(id('blessing-text').value, 'Draft'); assert.equal(id('blessing-submit-btn').disabled, false);
    server.failWrite = false; server.failRead = true;
    id('blessing-form').dispatchEvent(new window.Event('submit', { cancelable: true })); await tick();
    assert.equal(server.blessings.length, 1); assert.match(id('blessings-wall').textContent, /Draft/);
    assert.equal(id('blessing-published').hidden, false);
});

test('photos publish, all uploaded photos show delete, and confirmation can be cancelled', async t => {
    const { window, server, id, run, storage } = await page(t);
    server.photos.push({ id: 'other', url: photoURL, caption: 'Someone else', owner: 'b'.repeat(48) });
    await run('syncFamily(true)');
    id('home-add-photo').click();
    run(`setPhotoPreview('${photoURL}')`); id('photo-caption').value = 'My test';
    id('photo-form').dispatchEvent(new window.Event('submit', { cancelable: true })); await tick();
    assert.equal(server.photos.length, 2); assert.equal(id('photo-submit-btn').disabled, false);
    assert.equal(server.photos[0].owner, storage.getItem('nakache_family_device_v1'));
    const buttons = id('photo-gallery').querySelectorAll('.photo-delete');
    assert.equal(buttons.length, 2);
    window.confirm = () => false; buttons[0].click(); await tick(); assert.equal(server.photos.length, 2);
    window.confirm = () => true; buttons[0].click(); await tick();
    assert.equal(server.photos.length, 1); assert.equal(server.photos[0].id, 'other');
});

test('the lightbox lets invited members remove a photo from another browser', async t => {
    const { run, server, storage, id } = await page(t);
    server.photos.push({ id: 'own', url: photoURL, owner: storage.getItem('nakache_family_device_v1') }, { id: 'other', url: photoURL, owner: 'b'.repeat(48) });
    await run('syncFamily(true)');
    id('photo-gallery').children[2].querySelector('button').click(); assert.equal(id('lightbox-delete').hidden, false);
    id('lightbox-delete').click(); await tick();
    assert.equal(id('lightbox-modal').classList.contains('hidden'), true);
    assert.equal(server.photos.length, 1);
    assert.equal(server.photos[0].id, 'own');
    id('photo-gallery').children[0].querySelector('button').click();
    assert.equal(id('lightbox-delete').hidden, true);
});

test('failed photo upload preserves the chosen image and unlocks retry and cancellation', async t => {
    const { window, server, id, run } = await page(t);
    id('home-add-photo').click(); run(`setPhotoPreview('${photoURL}')`); id('photo-caption').value = 'Draft photo'; server.failWrite = true;
    id('photo-form').dispatchEvent(new window.Event('submit', { cancelable: true })); await tick();
    assert.equal(id('photo-preview-img').src, photoURL); assert.equal(id('photo-caption').value, 'Draft photo');
    assert.equal(id('photo-submit-btn').disabled, false); assert.equal(id('photo-cancel').disabled, false);
    server.failWrite = false; id('photo-form').dispatchEvent(new window.Event('submit', { cancelable: true })); await tick();
    assert.equal(server.photos.length, 1); assert.equal(id('photo-modal').classList.contains('hidden'), true);
});

test('transient server rejection retains the invitation and retry recovers', async t => {
    const { run, id, server, storage } = await page(t);
    server.failRead = true; await run('syncFamily(true)');
    assert.equal(storage.getItem('nakache_family_invitation_v1'), token);
    assert.equal(id('family-retry').hidden, false);
    server.failRead = false; id('family-retry').click(); await tick();
    assert.match(id('family-status').textContent, /Espace familial ouvert/);
});

test('help, mobile menu and Escape close correctly', async t => {
    const { window, run, id } = await page(t);
    id('mobile-menu-btn').click(); assert.equal(id('mobile-menu-btn').getAttribute('aria-expanded'), 'true');
    id('mobile-menu').querySelector('a').click(); assert.equal(id('mobile-menu-btn').getAttribute('aria-expanded'), 'false');
    run('toggleHelpModal(true)'); assert.equal(id('help-modal').classList.contains('hidden'), false);
    window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }));
    assert.equal(id('help-modal').classList.contains('hidden'), true);
});


test('old local additions can be shared without duplicating existing items', async t => {
    const { id, server } = await page(t, { localMemories: {
        blessings: [{ id: 'old-blessing', author: 'Test', text: 'Local draft', icon: '❤️' }],
        photos: [{ id: 'old-photo', url: photoURL, caption: 'Local photo' }],
    } });
    assert.equal(id('share-local').hidden, false);
    id('share-local').click(); await tick();
    assert.equal(server.blessings.length, 1); assert.equal(server.photos.length, 1);
    assert.equal(id('share-local').hidden, true);
});

test('photo links reject unsafe URLs and preview a valid image', async t => {
    const { window, id } = await page(t);
    window.Image = class { set src(value) { queueMicrotask(() => this.onload()); } };
    id('home-add-photo').click();
    id('photo-url-input').value = 'javascript:alert(1)';
    id('photo-url-input').dispatchEvent(new window.Event('input')); await tick();
    assert.equal(id('photo-submit-btn').hidden, true);
    id('photo-url-input').value = photoURL;
    id('photo-url-input').dispatchEvent(new window.Event('input')); await tick();
    assert.equal(id('photo-submit-btn').hidden, false);
    assert.equal(id('photo-preview-img').src, photoURL);
});

test('automatic refresh does not supersede a slow read already in progress', async t => {
    const { window, run } = await page(t);
    const originalFetch = window.fetch;
    let resolveRead;
    let reads = 0;
    const gate = new Promise(resolve => { resolveRead = resolve; });
    window.fetch = async (...args) => {
        reads++;
        await gate;
        return originalFetch(...args);
    };
    const pending = run('syncFamily(true)');
    await tick();
    assert.equal(await run('syncFamily()'), false);
    assert.equal(reads, 1);
    resolveRead();
    assert.equal(await pending, true);
});

test('older browsers can publish without AbortSignal.timeout or crypto.randomUUID', async t => {
    const { window, run, id, server } = await page(t);
    const timeout = window.AbortSignal.timeout;
    Object.defineProperty(window.AbortSignal, 'timeout', { value: undefined, configurable: true });
    t.after(() => Object.defineProperty(window.AbortSignal, 'timeout', { value: timeout, configurable: true }));
    Object.defineProperty(window.crypto, 'randomUUID', { value: undefined });
    assert.match(run('newMemoryId()'), /^[a-f0-9]{48}$/);
    id('author-name').value = 'Test'; id('blessing-text').value = 'Compatibility';
    id('blessing-form').dispatchEvent(new window.Event('submit', { cancelable: true })); await tick();
    assert.equal(server.blessings.length, 1);
});


test('family members can remove a legacy photo but cannot remove another author’s blessing', async t => {
    const { server, run, id } = await page(t);
    server.photos.push({ id: 'legacy-p-123', url: photoURL });
    server.blessings.push({ id: 'foreign-blessing', author: 'Other', text: 'Hello', icon: '❤️', owner: 'b'.repeat(48) });
    await run('syncFamily(true)');
    const removesBefore = server.calls.filter(call => call.operation === 'remove').length;
    await run("removeMemory('blessings', 'foreign-blessing')");
    assert.equal(server.calls.filter(call => call.operation === 'remove').length, removesBefore);
    id('photo-gallery').querySelector('.photo-delete').click(); await tick();
    assert.equal(server.photos.length, 0);
    assert.equal(server.blessings.length, 1);
});
