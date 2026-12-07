/* Kinopoisk CX for Lampa. Opens title pages in the TV browser. */
(function (root) {
    'use strict';
    var VERSION = '0.1.17';

    function positiveId(value) {
        var text = String(value == null ? '' : value).trim();
        return /^[1-9][0-9]{0,11}$/.test(text) ? text : '';
    }

    function inputId(value) {
        var text = String(value || '').trim();
        if (positiveId(text)) return positiveId(text);
        var match = /^https?:\/\/(?:www\.)?kinopoisk\.(?:ru|cx)\/(?:film|series)\/([1-9][0-9]{0,11})(?:[/?#]|$)/i.exec(text);
        return match ? match[1] : '';
    }

    function cardId(card) {
        card = card || {};
        var ids = [card.kinopoisk_id, card.kp_id, card.kinopoiskId, card.kpid,
            (card.external_ids || {}).kinopoisk_id];
        if (/^(?:kp|kinopoisk)$/i.test(card.source || '')) ids.push(card.id);
        for (var i = 0; i < ids.length; i++) if (positiveId(ids[i])) return positiveId(ids[i]);
        return '';
    }

    function isSeries(card) {
        return !!(card.name || card.original_name || card.first_air_date || card.number_of_seasons || card.type === 'tv' || card.media_type === 'tv');
    }

    function cardKey(card) {
        return [card.source || 'tmdb', isSeries(card) ? 'tv' : 'movie', card.id || card.original_title || card.original_name || card.title || card.name || 'unknown'].join(':');
    }

    function pageUrl(id, series) {
        id = positiveId(id);
        if (!id) throw new Error('Некорректный ID Кинопоиска');
        return 'https://www.kinopoisk.cx/' + (series ? 'series/' : 'film/') + id + '/';
    }

    if (!root || !root.Lampa || !(root.jQuery || root.$) || root.kinopoiskCxPlugin) return;
    root.kinopoiskCxPlugin = { version: VERSION };
    var L = root.Lampa, $ = root.jQuery || root.$;

    function notify(message) { L.Noty.show(message); }
    function restore(name) { L.Controller.toggle(name || 'content'); }
    function mappings() {
        var value = L.Storage.get('kinopoisk_cx_ids', {});
        return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    }
    function knownId(card) { return positiveId(mappings()[cardKey(card)]) || cardId(card); }

    function lookupQuery(card) {
        var patterns = [];
        var imdb = card.imdb_id || (card.external_ids || {}).imdb_id;
        var tmdb = positiveId(card.tmdb_id) ||
            ((!card.source || /^(tmdb|cub)$/i.test(card.source)) && positiveId(card.id));
        if (tmdb) patterns.push('{ ?item wdt:' + (isSeries(card) ? 'P4983' : 'P4947') + ' "' + tmdb + '" }');
        if (/^tt[0-9]+$/.test(imdb)) patterns.push('{ ?item wdt:P345 "' + imdb + '" }');
        return patterns.length ? 'SELECT DISTINCT ?kp WHERE { hint:Query hint:optimizer "None" . ' + patterns.join(' UNION ') +
            ' ?item wdt:P2603 ?kp . } LIMIT 2' : '';
    }

    var pendingLookup = 0;
    function resolveId(card, back, done) {
        var token = ++pendingLookup;
        var id = knownId(card);
        if (id) return done(id);
        var query = lookupQuery(card);
        if (!query) return askId(card, back, done);
        var activity = L.Activity.active();
        function current() { return token === pendingLookup && activity === L.Activity.active(); }
        notify('Ищу ID Кинопоиска…');
        $.ajax({
            url: 'https://query.wikidata.org/sparql',
            data: { format: 'json', query: query }, dataType: 'json', timeout: 8000
        }).done(function (data) {
            if (!current()) return;
            var rows = data && data.results && data.results.bindings;
            var match = Array.isArray(rows) && rows.length === 1 && rows[0].kp && positiveId(rows[0].kp.value);
            if (!match) return askId(card, back, done);
            var saved = mappings();
            saved[cardKey(card)] = match;
            L.Storage.set('kinopoisk_cx_ids', saved);
            done(match);
        }).fail(function () {
            if (current()) askId(card, back, done);
        });
    }

    function askId(card, back, done) {
        L.Input.edit({ title: 'ID или ссылка Кинопоиска', value: knownId(card), free: true, nosave: true }, function (value) {
            var id = inputId(value);
            restore(back);
            if (!id) return notify('Нужен числовой ID или ссылка kinopoisk.ru / kinopoisk.cx');
            var saved = mappings();
            saved[cardKey(card)] = id;
            L.Storage.set('kinopoisk_cx_ids', saved);
            done(id);
        });
    }

    function openWebOSBrowser(url) {
        var service = root.webOS && root.webOS.service;
        if (!service || typeof service.request !== 'function') {
            return notify('Lampa не получила доступ к запуску браузера webOS');
        }
        function failed(error) {
            var detail = error && (error.errorText || error.message || error.errorCode);
            notify('Не удалось открыть браузер LG' + (detail ? ': ' + detail : ''));
        }
        try {
            service.request('luna://com.webos.applicationManager', {
                method: 'launch',
                parameters: { id: 'com.webos.app.browser', params: { target: url } },
                onFailure: failed
            });
        } catch (error) { failed(error); }
    }

    function attach(event) {
        if (!event || event.type !== 'complite') return;
        var card = event.data && event.data.movie;
        var container = event.object && event.object.activity && event.object.activity.render();
        if (!container && event.body) container = event.body;
        if (!card || !container || !container.find || container.find('.cx-launch').length) return;
        var launch = $('<div class="full-start__button selector cx-launch" data-subtitle="Кинопоиск CX · 0.1.17"><svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg><span>CX · Смотреть</span></div>');
        launch.on('hover:enter', function () {
            function open(id) {
                var url = pageUrl(id, isSeries(card));
                if ((L.Platform && L.Platform.is('webos')) ||
                    (root.webOS && root.webOS.platform && root.webOS.platform.tv)) {
                    return openWebOSBrowser(url);
                }
                var bridge = root.AndroidJS;
                if (bridge && typeof bridge.openBrowser === 'function') {
                    try { bridge.openBrowser(url); return; }
                    catch (ignore) { /* Try the Android intent URI below. */ }
                }
                var version = '';
                try { if (bridge) version = bridge.appVersion(); } catch (ignore) {}
                notify('Запрос браузеру через intent · Lampa APK ' + (version || 'неизвестна'));
                var link = root.document.createElement('a');
                link.href = url.replace(/^https:/, 'intent:') +
                    '#Intent;scheme=https;action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;end';
                root.document.body.appendChild(link);
                try { link.click(); } finally { link.remove(); }
            }
            var current = L.Controller.enabled();
            resolveId(card, current && current.name, open);
        });
        var anchor = container.find('.view--torrent').first();
        if (anchor.length) anchor.after(launch);
        else container.find('.full-start__buttons').first().append(launch);
    }

    var initialized = false;
    function init() {
        if (initialized) return;
        initialized = true;
        L.Listener.follow('full', attach);
        try {
            var active = L.Activity.active();
            if (active && active.component === 'full' && active.card) {
                attach({ type: 'complite', data: { movie: active.card }, object: { activity: active.activity } });
            }
        } catch (ignore) {}
    }
    if (root.appready) init();
    else L.Listener.follow('app', function (event) { if (event.type === 'ready') init(); });
}(typeof window !== 'undefined' ? window : null));
