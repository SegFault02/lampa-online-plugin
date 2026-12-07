/* Kinopoisk CX for Lampa, experimental 0.1.15. No proxy or API key required.
 * CX pages can open in the Android browser. Native playback only accepts direct
 * HTTP(S) media URLs; it does not execute fetched scripts or decrypt players.
 */
(function (root) {
    'use strict';
    var VERSION = '0.1.15';
    var COMPONENT = 'kinopoisk_cx';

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

    function httpUrl(value, base) {
        try {
            var url = new URL(String(value || '').trim(), base);
            return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : '';
        } catch (ignore) { return ''; }
    }

    function mediaUrl(value, base) {
        var url = httpUrl(value, base);
        return url && /\.(?:m3u8|mp4|webm)(?:[?#]|$)/i.test(url) ? url : '';
    }

    function decode(value) {
        return String(value || '').replace(/\\\//g, '/').replace(/\\u0026/gi, '&')
            .replace(/&amp;|&#0*38;|&#x0*26;/gi, '&').replace(/&quot;|&#0*34;/gi, '"')
            .replace(/&#0*39;|&apos;/gi, "'");
    }

    function attribute(tag, key) {
        var match = new RegExp('(?:^|\\s)' + key + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i').exec(tag);
        return match ? decode(match[1] || match[2] || match[3]) : '';
    }

    // Parse text only: remote HTML/scripts are never inserted into Lampa's DOM.
    function parsePage(body, base) {
        var text = String(body || '');
        var streams = [], frames = [], seen = {};
        function add(value, title) {
            var url = mediaUrl(decode(value), base);
            if (url && !seen[url]) {
                seen[url] = true;
                streams.push({ url: url, title: String(title || 'Видео').slice(0, 150), referer: base });
            }
        }
        function walk(node, title, depth) {
            if (!node || depth > 8) return;
            if (typeof node === 'string') return add(node, title);
            if (Array.isArray(node)) {
                node.slice(0, 200).forEach(function (item) { walk(item, title, depth + 1); });
                return;
            }
            if (typeof node !== 'object') return;
            var name = node.title || node.label || node.name;
            var label = [title, typeof name === 'string' ? name : ''].filter(Boolean).join(' / ');
            ['file', 'url', 'src', 'hls'].forEach(function (key) {
                if (typeof node[key] === 'string') add(node[key], label);
            });
            ['playlist', 'folder', 'sources', 'episodes', 'seasons'].forEach(function (key) {
                if (node[key]) walk(node[key], label, depth + 1);
            });
        }
        try { walk(JSON.parse(text), '', 0); } catch (ignore) {}
        var clean = text.replace(/<!--[\s\S]*?-->/g, '');
        var tags = clean.match(/<(?:video|source)\b[^>]*>/gi) || [];
        tags.forEach(function (tag) { add(attribute(tag, 'src'), attribute(tag, 'label') || attribute(tag, 'title')); });
        var config = /["']?(?:file|hls)["']?\s*:\s*(["'])([^"'\r\n]+)\1/gi;
        var match;
        while ((match = config.exec(clean))) {
            // PlayerJS quality lists: [1080p]https://..., [720p]https://...
            var value = decode(match[2]);
            var quality = /\[([^\]]+)\]([^,]+)(?:,|$)/g, q;
            if (/^\[/.test(value)) {
                while ((q = quality.exec(value))) add(q[2].trim(), q[1]);
            } else add(value);
        }
        (clean.match(/<iframe\b[^>]*>/gi) || []).forEach(function (tag) {
            var url = httpUrl(attribute(tag, 'src') || attribute(tag, 'data-src'), base);
            if (url && frames.indexOf(url) < 0) frames.push(url);
        });
        return { streams: streams, frames: frames };
    }

    function sourceOptions(body, base) {
        var results = [], seen = Object.create(null);
        var selects = String(body || '').replace(/<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script>/gi, '').match(/<select\b[^>]*>[\s\S]*?<\/select>/gi) || [];
        selects.forEach(function (select) {
            var option = /(<option\b[^>]*>)([\s\S]*?)(?=<option\b|<\/option>|<\/select>)/gi, m;
            while ((m = option.exec(select))) {
                var value = attribute(m[1], 'value'), label = decode(m[2].replace(/<[^>]+>/g, '')).trim();
                var provider = /\[([^\]]+)\]\s*$/.exec(attribute(m[1], 'title')) || /^\s*▶\s*([^·]+)/.exec(label);
                var direct = /^https:\/\//i.test(value) ? httpUrl(value, base) : '';
                if ((!direct && !provider) || !label || seen[label]) continue;
                seen[label] = true;
                results.push({ title: label.slice(0, 150), url: direct, key: provider ? provider[1].trim().toLowerCase() : '' });
            }
        });
        return results;
    }

    function matchingFrame(body, page, id) {
        var host = new URL(page).hostname;
        if (!/(^|\.)(kinopoisk\.cx|bigcdn\.vip)$/i.test(host)) return '';
        return parsePage(body, page).frames.filter(function (value) {
            var frameUrl = new URL(value);
            return frameUrl.protocol === 'https:' && frameUrl.hostname === 'linkpp.ink' &&
                frameUrl.searchParams.get('id') === String(id);
        })[0] || '';
    }

    // Cross-origin windows expose child counts. They do not expose URLs or HTTP status.
    function frameReport(win) {
        try {
            var children = win.length, nested = 0;
            for (var i = 0; i < Math.min(children, 32); i++) nested += win[i].length;
            return 'CX: вложенных окон ' + children + ', внутри них ' + nested +
                (children > 32 ? ' (проверены первые 32)' : '') + '.';
        } catch (ignore) { return 'WebView не предоставил сведения о вложенных окнах.'; }
    }

    function responseBody(data, requestedUrl) {
        if (typeof data === 'string') {
            try {
                var parsed = JSON.parse(data);
                if (parsed && typeof parsed.body === 'string' && (parsed.headers || parsed.currentUrl)) data = parsed;
            } catch (ignore) {}
        }
        if (data && typeof data === 'object' && typeof data.body === 'string') {
            return { text: data.body, url: httpUrl(data.currentUrl, requestedUrl) || requestedUrl };
        }
        return { text: typeof data === 'string' ? data : JSON.stringify(data || {}), url: requestedUrl };
    }

    var core = { positiveId: positiveId, inputId: inputId, cardId: cardId, cardKey: cardKey,
        isSeries: isSeries, pageUrl: pageUrl, httpUrl: httpUrl, mediaUrl: mediaUrl,
        parsePage: parsePage, sourceOptions: sourceOptions, matchingFrame: matchingFrame, frameReport: frameReport, responseBody: responseBody };
    if (typeof module !== 'undefined' && module.exports) module.exports = core;
    if (!root || !root.Lampa || !(root.jQuery || root.$) || root.kinopoiskCxPlugin) return;
    root.kinopoiskCxPlugin = { version: VERSION };
    var L = root.Lampa, $ = root.jQuery || root.$;

    function escaped(text) {
        return String(text || '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
            .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function notify(message) { L.Noty.show(message); }
    function restore(name) { L.Controller.toggle(name || 'content'); }
    function titleOf(card) { return card.title || card.name || 'Кинопоиск CX'; }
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

    function menu(card, suppliedId, previous) {
        var enabled = L.Controller.enabled();
        var back = previous || (enabled && enabled.name) || 'content';
        var id = suppliedId || knownId(card);
        if (!id) return resolveId(card, back, function (value) { menu(card, value, back); });
        L.Select.show({
            title: 'Кинопоиск CX ' + VERSION + ' · ' + id,
            items: [
                { title: 'Выбрать источник и озвучку', subtitle: 'Для сериалов — сезон и серия', action: 'sources' },
                { title: 'Плеер сайта внутри Lampa', subtitle: 'Без сервера · управление пультом нужно проверить', action: 'website' },
                { title: 'Попробовать плеер Lampa', subtitle: 'Экспериментально: только открытый адрес видеопотока', action: 'native' },
                { title: 'Изменить ID Кинопоиска', action: 'id' }
            ],
            onBack: function () { restore(back); },
            onSelect: function (item) {
                restore(back);
                if (item.action === 'id') return askId(card, back, function (value) { menu(card, value, back); });
                L.Activity.push({ component: COMPONENT, title: titleOf(card) + ' · CX',
                    cx_card: card, cx_id: id, cx_mode: item.action, url: '' });
            }
        });
    }

    function Component(object) {
        var network = new L.Reguest(), alive = true, generation = 0;
        var requestTimer = null, loadTimer = null, totalTimer = null, frame = null, last = null;
        var card = object.cx_card || {}, url = object.cx_id ? pageUrl(object.cx_id, isSeries(card)) : '';
        var html = $('<div class="cx-screen"><div class="cx-toolbar"></div><div class="cx-status"></div><div class="cx-stage"></div><pre class="cx-debug" aria-label="Журнал CX"></pre></div>');
        var toolbar = html.find('.cx-toolbar'), status = html.find('.cx-status'), stage = html.find('.cx-stage');
        var debugBox = html.find('.cx-debug'), logLines = [];
        function trace(step, value) {
            var now = new Date();
            var time = [now.getHours(),now.getMinutes(),now.getSeconds()].map(function(n){return ('0'+n).slice(-2);}).join(':');
            logLines.push(time + '  ' + step + (value == null ? '' : '  ' + String(value).replace(/[\r\n]+/g,' ').slice(0,8192)));
            if (logLines.length > 60) logLines.shift();
            debugBox.text(logLines.join('\n'));
            debugBox[0].scrollTop = debugBox[0].scrollHeight;
        }
        function history() {
            var items = logLines.slice().reverse().map(function(line){return {title:escaped(line)};});
            L.Select.show({title:'Журнал CX · последние события', items:items,
                onBack:function(){restore('content');}, onSelect:function(){restore('content');}});
        }
        trace('CX ' + VERSION, titleOf(card));
        var webRequest = null, resumePage = '', resumeChoice = '';
        var probeOrigin = 'https://segfault02.github.io';
        var probeUrl = probeOrigin + '/lampa-online-plugin/webview-test.html';
        var buttons = [], showSources = object.cx_mode === 'sources';
        var catalogKey = 'cx_catalog_' + (object.cx_id || cardKey(card));
        var selectionKey = 'cx_choice_' + (object.cx_id || cardKey(card));
        var catalog = L.Storage.get(catalogKey, null);
        if (catalog && Array.isArray(catalog.rows)) catalog.rows = catalog.rows.filter(function (r) { return r && typeof r.name === 'string' && r.name.trim(); });
        if (!catalog || !Array.isArray(catalog.rows) || !catalog.rows.length) {
            catalog = {note: 'Возможные источники · доступность не проверена', rows: [
                {name: 'Alloha'}, {name: 'Veoveo'}, {name: 'Turbo'}
            ]};
            if (String(object.cx_id) === '4855987') {
                catalog.note = 'По предыдущему просмотру страницы · доступность не проверена';
                catalog.rows[0].voice = 'HDrezka Studio'; catalog.rows[0].quality = 'WEB-DL';
                catalog.rows[1].voice = 'ColdFilm';
            }
        }
        var panel = null, columns = [[], []], side = 0, pos = [0, 0];
        function panelFocus(column, index) {
            var cells = columns[column];
            if (!cells.length) return;
            side = column;
            pos[column] = Math.max(0, Math.min(index, cells.length - 1));
            var el = cells[pos[column]][0];
            L.Controller.collectionSet(panel);
            L.Controller.collectionFocus(el, panel);
            if (el.scrollIntoView) { try { el.scrollIntoView({block:'nearest'}); } catch (ignore) { el.scrollIntoView(false); } }
        }
        function chooseEpisode(row, done, back) {
            var previous = L.Storage.get(selectionKey, {}) || {};
            var seasons = {};
            function addSeason(number, count) {
                if (number == null || !/^\d{1,4}$/.test(String(number))) return null;
                var season = seasons[number] || {number: Number(number), count: 0, episodes: {}};
                seasons[number] = season;
                if (Number(count) > 0 && Number(count) <= 5000) season.count = Number(count);
                return season;
            }
            function addEpisode(ep, seasonNumber) {
                if (!ep || !positiveId(ep.episode_number)) return;
                var season = addSeason(ep.season_number == null ? seasonNumber : ep.season_number);
                if (season) season.episodes[ep.episode_number] = ep.name || '';
            }
            (Array.isArray(card.seasons) ? card.seasons : []).forEach(function (s) {
                if (!s) return;
                addSeason(s.season_number, s.episode_count);
                if (Array.isArray(s.episodes)) s.episodes.forEach(function (ep) { addEpisode(ep, s.season_number); });
            });
            var total = Math.min(Number(card.number_of_seasons) || 0, 500);
            for (var n = 1; n <= total; n++) addSeason(n, total === 1 ? card.number_of_episodes : 0);
            var episodes = card.cx_episodes || {};
            [episodes.episodes_original, episodes.episodes].forEach(function (list) {
                if (Array.isArray(list)) list.forEach(function (ep) { addEpisode(ep, total === 1 ? 1 : null); });
            });
            function enterNumber(label, initial, allowZero, next, cancel) {
                L.Input.edit({title: label, value: String(initial == null ? '' : initial), free: true, nosave: true}, function (v) {
                    if (!/^\d{1,4}$/.test(String(v)) || (!allowZero && Number(v) === 0)) {
                        if (v) notify('Введите номер цифрами');
                        return cancel();
                    }
                    next(Number(v));
                });
            }
            function episodeList(season) {
                var nums = Object.keys(season.episodes).map(Number);
                for (var n = 1; n <= season.count; n++) if (!(n in season.episodes)) nums.push(n);
                nums.sort(function (a,b) { return a-b; });
                var items = nums.map(function (n) {
                    var name = season.episodes[n];
                    return {title: 'Серия ' + n + (name ? ' · ' + escaped(name) : ''), number: n,
                        selected: previous.season === season.number && previous.episode === n};
                });
                if (!season.count) items.push({title:'Ввести номер серии', manual:true});
                L.Select.show({title:'Сезон ' + season.number + ' · Серии', items:items, onBack: seasonList,
                    onSelect:function (item) {
                        function finish(n) { done({name: row.name, voice: row.voice, quality: row.quality, season: season.number, episode: n}); }
                        if (item.manual) enterNumber('Номер серии', previous.season === season.number ? previous.episode : null, false, finish, function () { episodeList(season); });
                        else finish(item.number);
                    }});
            }
            function seasonList() {
                var items = Object.keys(seasons).map(Number).sort(function (a,b) { return a-b; }).map(function (n) {
                    return {title: n ? 'Сезон ' + n : 'Спецвыпуски', number:n, selected:previous.season === n};
                });
                if (!total) items.push({title:'Ввести номер сезона', manual:true});
                L.Select.show({title:'Выберите сезон', items:items, onBack:back, onSelect:function (item) {
                    if (item.manual) enterNumber('Номер сезона', previous.season, true, function (n) { episodeList(addSeason(n)); }, seasonList);
                    else episodeList(seasons[item.number]);
                }});
            }
            seasonList();
        }
        function pickSource(focus) {
            showSources = true;
            stopRequests(); removeFrame();
            var saved = L.Storage.get(selectionKey, {}) || {};
            var names = [], tracks = [];
            catalog.rows.forEach(function (r) { if (names.indexOf(r.name) < 0) names.push(r.name); });
            toolbar.hide();
            panel = $('<div class="cx-picker"></div>').appendTo(stage);
            var left = $('<div class="cx-list"></div>').appendTo(panel);
            var right = $('<div class="cx-list"></div>').appendTo(panel);
            $('<h2></h2>').text('Источники').appendTo(left);
            statusText(titleOf(card) + ' · ' + catalog.note);
            columns = [[], []];
            function cell(parent, column, label, action) {
                var index = columns[column].length;
                var item = $('<div class="selector cx-row"></div>').text(label).appendTo(parent);
                columns[column].push(item);
                item.on('hover:focus', function () { side = column; pos[column] = index; });
                item.on('hover:enter', function () { trace('Выбор', typeof label === 'string' ? label : text); action(); });
                return item;
            }
            function showTracks(index) {
                right.empty();
                columns[1] = [];
                $('<h2></h2>').text('Перевод · ' + names[index]).appendTo(right);
                tracks = catalog.rows.filter(function (r) { return r.name === names[index]; });
                tracks.forEach(function (row) {
                    var label = row.voice || 'Перевод не указан';
                    if (row.quality) label += ' · ' + row.quality;
                    var item = cell(right, 1, label, function () {
                        function finish(choice) {
                            saved = choice; L.Storage.set(selectionKey, choice);
                            restore('content');
                            right.find('.cx-chosen').removeClass('cx-chosen'); item.addClass('cx-chosen');
                            var episode = choice.episode ? ' · Сезон ' + choice.season + ' · Серия ' + choice.episode : '';
                            statusText('Выбрано: ' + row.name + ' · ' + label + episode);
                        }
                        if (isSeries(card) || card.cx_episodes || (card.seasons && card.seasons.length))
                            chooseEpisode(row, finish, function () { restore('content'); });
                        else finish(row);
                    });
                    if (saved.name === row.name && saved.voice === row.voice && saved.quality === row.quality) item.addClass('cx-chosen');
                });
                left.find('.cx-current').removeClass('cx-current');
                columns[0][index].addClass('cx-current');
                pos[1] = 0;
                tracks.forEach(function (r, i) { if (saved.name === r.name && saved.voice === r.voice && saved.quality === r.quality) pos[1] = i; });
            }
            names.forEach(function (name, index) {
                cell(left, 0, name, function () { showTracks(index); panelFocus(1, pos[1]); })
                    .on('hover:focus', function () { showTracks(index); });
            });
            cell(left, 0, 'Журнал', history);
            cell(left, 0, 'Обновить с CX', function () {
                if (!url) return resolveId(card, 'content', function (id) {
                    object.cx_id = id;
                    url = pageUrl(id, isSeries(card));
                    catalogKey = 'cx_catalog_' + id;
                    selectionKey = 'cx_choice_' + id;
                    nestedPlayer();
                });
                nestedPlayer();
            });
            cell(left, 0, 'Другие режимы · ' + VERSION, function () { menu(card); });
            cell(left, 0, 'Назад', function () { L.Activity.backward(); });
            pos = [Math.max(0, names.indexOf(saved.name)), 0];
            showTracks(pos[0]); side = 0; if (focus !== false) panelFocus(0, pos[0]);
        }

        function statusText(text) { status.text(text); trace(text); }
        function stopRequests() {
            generation++;
            if (webRequest) { webRequest.abort(); webRequest = null; }
            network.clear();
            clearTimeout(requestTimer);
            clearTimeout(totalTimer);
        }
        function removeFrame() {
            clearTimeout(loadTimer);
            if (frame && frame.data('cx-ready')) root.removeEventListener('message', frame.data('cx-ready'));
            if (frame) { frame.off().attr('src', 'about:blank').remove(); frame = null; }
            panel = null; toolbar.show(); stage.empty();
        }
        function toolbarFocus(button) {
            if (!alive) return;
            if (frame && frame[0].contentWindow) root.focus();
            L.Controller.collectionSet(toolbar);
            L.Controller.collectionFocus((button || last || buttons[0])[0], toolbar);
        }
        function moveButton(direction) {
            var index = buttons.indexOf(last);
            index = Math.max(0, Math.min(buttons.length - 1, (index < 0 ? 0 : index) + direction));
            last = buttons[index];
            toolbarFocus(last);
        }
        function button(text, action) {
            var item = $('<div class="cx-button selector"></div>').text(text);
            item.on('hover:enter', function () { trace('Выбор', typeof label === 'string' ? label : text); action(); }).on('hover:focus', function () { last = item; });
            toolbar.append(item); buttons.push(item); return item;
        }
        function request(target, referer, token, done, fail) {
            if (!alive || token !== generation) return;
            var settled = false;
            function finish(callback, value) {
                if (settled || !alive || token !== generation) return;
                settled = true; clearTimeout(requestTimer); callback(value);
            }
            requestTimer = setTimeout(function () { finish(fail, 'Сайт не ответил за 12 секунд'); }, 12500);
            var headers = {};
            if (referer) headers.Referer = referer;
            var params = { dataType: 'text', timeout: 12000, returnHeaders: true, headers: headers };
            var method = L.Platform.is('android') ? 'native' : 'silent';
            function attempt(retry) {
                trace(method + (retry ? ' HTTP/1.1 GET' : ' GET'), target);
                var options = $.extend({}, params, { disableH2: retry });
                function failed(error) {
                    if (settled || !alive || token !== generation) return;
                    var code = Number(error && error.status) || 0;
                    trace('Ошибка ' + method, (code ? 'HTTP ' + code : 'без HTTP-статуса') + (error && error.message ? ' · ' + error.message : ''));
                    if (!retry && method === 'native' && !code) {
                        clearTimeout(requestTimer);
                        requestTimer = setTimeout(function () { finish(fail, 'Истекло время ожидания CX'); }, 12500);
                        return attempt(true);
                    }
                    finish(fail, code > 0 ? 'Сайт ответил HTTP ' + code : 'Нет HTTP-ответа от сайта');
                }
                try {
                    network[method](target, function (data) { var result = responseBody(data, target); trace('Ответ ' + method, result.url); finish(done, result); }, failed, false, options);
                } catch (error) { failed(error); }
            }
            attempt(false);
        }
        function probeCxPage() {
            if (!frame || frame.attr('src') !== url || frame.data('cx-probing')) return;
            var token = generation, current = frame;
            current.data('cx-probing', true);
            trace('Проверка CX', 'Отдельный запрос. WebView не передаёт внутреннюю ошибку чужого окна.');
            function result(message) {
                if (!alive || token !== generation || frame !== current) return;
                current.data('cx-probing', false);
                statusText('Диагностика CX · ' + message);
            }
            refreshRequest(url, '', token, function (page) {
                var player = matchingFrame(page.text, page.url, object.cx_id);
                if (!player) return result('Карточка загружена, ссылки на список для этого ID в ответе нет.');
                refreshRequest(player, new URL(page.url).origin + '/', token, function (listing) {
                    var count = sourceOptions(listing.text, listing.url).length;
                    result('linkpp.ink ответил. Источников в HTML: ' + count + '. Внутренняя ошибка плеера недоступна.');
                }, function (reason) { result('Запрос списка linkpp.ink: ' + reason); });
            }, function (reason) { result('Запрос карточки: ' + reason + '. Запрос списка не выполнен.'); });
        }
        function embed(target, preferred) {
            if (!alive || !httpUrl(target)) return;
            stopRequests(); removeFrame();
            frame = $('<iframe class="cx-frame" title="Плеер Кинопоиск CX" tabindex="0" allow="autoplay; fullscreen; picture-in-picture; encrypted-media" allowfullscreen referrerpolicy="origin" sandbox="allow-scripts allow-same-origin allow-presentation"></iframe>');
            frame.data('cx-choice', preferred || '');
            var test = target === probeUrl, loaded = false;
            frame.on('load', function () {
                loaded = true;
                trace('iframe load', frameReport(frame[0].contentWindow));
                if (test) return;
                clearTimeout(loadTimer);
                loadTimer = setTimeout(function () { if (!alive || !frame) return;
                    var win = frame[0].contentWindow;
                    trace('Проверка через 5 с', frameReport(win));
                    try { if (win.length === 1 && win[0].length === 0) probeCxPage(); } catch (ignore) {} }, 5000);
                statusText('При чёрном экране нажмите «Проверить окно CX».');
            });
            if (test) {
                function onProbe(event) {
                    if (!frame || event.source !== frame[0].contentWindow || event.origin !== probeOrigin) return;
                    var reports = {ready:'Тест WebView загружен. Выберите «Управлять плеером» для ручного запуска.',
                        playing:'WebView воспроизводит MP4 во вложенном окне.',
                        blocked:'WebView ожидает нажатия. Выберите «Управлять плеером» и нажмите OK на кнопке ролика.',
                        ended:'Тест WebView пройден: ролик воспроизведён.',
                        unsupported:'WebView сообщил об ошибке формата или декодирования MP4.',
                        network:'WebView не смог загрузить MP4.', failed:'WebView прервал воспроизведение.'};
                    var d = event.data;
                    if (d && d.kind === 'cx-probe' && Object.prototype.hasOwnProperty.call(reports, d.state)) {
                        clearTimeout(loadTimer); statusText(reports[d.state]);
                    }
                }
                root.addEventListener('message', onProbe);
                frame.data('cx-ready', onProbe);
            } else if (preferred) {
                var targetOrigin = new URL(target).origin;
                function onReady(event) {
                    if (!frame || event.source !== frame[0].contentWindow || event.origin !== targetOrigin) return;
                    if (!event.data || event.data.source !== 'kinobox' || event.data.type !== 'ready') return;
                    event.source.postMessage({source: 'kinobox', type: 'preferred-player', player: preferred}, targetOrigin);
                }
                root.addEventListener('message', onReady);
                frame.data('cx-ready', onReady);
            }
            trace('iframe src', target);
            frame.attr('src', target);
            statusText(test ? 'Проверяем видео внутри WebView…' : 'Открываем плеер сайта…');
            stage.append(frame);
            loadTimer = setTimeout(function () {
                if (alive && (test || !loaded)) statusText(test ? 'Тестовая страница WebView не ответила.' : 'Нет события загрузки страницы CX.');
            }, 18000);
        }
        function refreshRequest(target, referer, token, done, fail) {
            request(target, referer, token, done, function (nativeError) {
                if (!alive || token !== generation) return;
                var xhr = new XMLHttpRequest();
                webRequest = xhr;
                function deliver(callback, value) {
                    if (webRequest !== xhr || !alive || token !== generation) return;
                    webRequest = null;
                    callback(value);
                }
                function unavailable() {
                    deliver(fail, nativeError + '. Android не сообщил конечный адрес. WebView не предоставил ответ');
                }
                try {
                    trace('WebView GET', target);
                    xhr.open('GET', target, true);
                    xhr.timeout = 10000;
                    xhr.onerror = function () { trace('WebView: ошибка загрузки', target); unavailable(); };
                    xhr.ontimeout = function () { trace('WebView: тайм-аут', target); unavailable(); };
                    xhr.onload = function () {
                        trace('WebView HTTP ' + xhr.status, xhr.responseURL || 'конечный URL неизвестен');
                        if (!xhr.responseURL || !xhr.status) return unavailable();
                        var page = xhr.responseURL;
                        var cardReturned = xhr.status === 403 && target === url &&
                            matchingFrame(xhr.responseText, page, object.cx_id);
                        if ((xhr.status >= 200 && xhr.status < 300) || cardReturned) {
                            deliver(done, {url: page, text: xhr.responseText});
                        } else {
                            deliver(fail, 'WebView: ' + new URL(page).hostname + ' — HTTP ' + xhr.status);
                        }
                    };
                    xhr.send();
                } catch (ignore) { unavailable(); }
            });
        }
        function nestedPlayer() {
            stopRequests(); if (!panel) removeFrame();
            var token = generation;
            statusText('Получаем свежую ссылку на плеер…');
            refreshRequest(url, '', token, function (response) {
                var parsed = parsePage(response.text, response.url);
                // Prefer the player observed on CX, never a random advertising frame.
                var player = parsed.frames.filter(function (value) {
                    return /^https:\/\/(?:[a-z0-9-]+\.)?linkpp\.ink\//i.test(value);
                })[0];
                if (player) {
                    trace('Ссылка linkpp', player);
                    var origin = new URL(response.url).origin;
                    statusText('Читаем список источников с linkpp.ink…');
                    refreshRequest(player, origin + '/', token, function (listing) {
                        trace('Страница списка', listing.url);
                        var choices = sourceOptions(listing.text, listing.url);
                        if (!choices.length) {
                            statusText('linkpp.ink ответил, но в HTML нет списка источников. Можно открыть страницу CX.');
                            return;
                        }
                        var rows = choices.map(function (choice) {
                            var parts = choice.title.replace(/^\s*▶\s*/, '').split(/\s*·\s*/);
                            return {name: choice.key || parts[0], voice: parts[1] || '', quality: parts.slice(2).join(' · ')};
                        });
                        catalog = {note: 'Список получен с CX', rows: rows};
                        L.Storage.set(catalogKey, {note: 'Сохранённый список CX', rows: rows});
                        pickSource();
                    }, function (reason) { statusText('linkpp.ink: ' + reason); });
                }
                else statusText('Вложенный плеер не найден. Откройте «Страница CX».');
            }, function (reason) { statusText('Страница CX: ' + reason + '.'); });
        }
        function website() { embed(url); }
        function play(stream) {
            if (!alive || !mediaUrl(stream.url)) return;
            stopRequests(); removeFrame(); restore('content');
            statusText('Передано плееру Lampa. Назад — к выбору режима.');
            // Headers are a hint to supported Lampa players, not a proxy.
            L.Player.play({ url: stream.url, title: titleOf(card) + ' · ' + stream.title, card: card,
                headers: { Referer: stream.referer } });
        }
        function chooseStreams(streams) {
            stopRequests();
            L.Select.show({ title: 'Найденные видеопотоки', items: streams.map(function (stream) {
                    return { title: escaped(stream.title), stream: stream };
                }),
                onBack: function () { restore('content'); },
                onSelect: function (item) { play(item.stream); }
            });
        }
        function nativeMode() {
            stopRequests(); removeFrame();
            var token = generation, visited = {}, count = 0, streams = [], issue = '';
            var queue = [{ url: url, referer: '', depth: 0 }], finished = false;
            function complete() {
                if (finished || !alive || token !== generation) return;
                finished = true;
                if (streams.length) return chooseStreams(streams);
                stopRequests();
                statusText(issue || 'Страницы загружены, но открытая ссылка на видео не найдена.');
                toolbarFocus(buttons[1]);
            }
            function next() {
                if (finished || !alive || token !== generation) return;
                if (!queue.length || count >= 5) return complete();
                var entry = queue.shift();
                if (visited[entry.url]) return next();
                visited[entry.url] = true; count++;
                statusText('Ищем видеопоток · страница ' + count + ' из 5…');
                request(entry.url, entry.referer, token, function (response) {
                    var result = parsePage(response.text, response.url);
                    result.streams.forEach(function (stream) {
                        if (!streams.some(function (old) { return old.url === stream.url; })) streams.push(stream);
                    });
                    if (entry.depth < 2) result.frames.slice(0, 3).forEach(function (value) {
                        queue.push({ url: value, referer: response.url, depth: entry.depth + 1 });
                    });
                    next();
                }, function (reason) {
                    issue = (entry.depth ? 'Вложенный плеер: ' : 'Страница CX: ') + reason + '.';
                    next();
                });
            }
            totalTimer = setTimeout(function () { issue = 'Поиск остановлен через 32 секунды.'; complete(); }, 32000);
            next();
        }
        button('Назад', function () { L.Activity.backward(); });
        button('Страница CX', website);
        button('Плеер Lampa', nativeMode);
        button('Управлять плеером', function () {
            if (!frame) return notify('Сначала откройте плеер сайта');
            statusText('Фокус в плеере сайта. Если пульт не работает, понадобится режим мыши.');
            frame[0].focus();
        });
        button('Повторить', function () { if (frame) embed(frame.attr('src')); else website(); });
        button('Источники CX', pickSource);
        button('Проверить окно CX', function () {
            if (!frame || frame.attr('src') === probeUrl) return statusText('Сначала откройте «Страница CX».');
            var report = frameReport(frame[0].contentWindow);
            var engine = /(?:Chrome|Chromium)\/(\d+)/.exec(root.navigator.userAgent);
            statusText(report + (engine ? ' Chromium ' + engine[1] + '.' : ''));
            probeCxPage();
        });
        button('Журнал', history);
        button('Тест WebView', function () { embed(probeUrl); });
        button('Тест MX / Lampa', function () {
            stopRequests(); removeFrame();
            statusText('Тестовый ролик проверяет воспроизведение MP4 через Lampa.');
            L.Player.play({url: 'https://media.w3.org/2010/05/bunny/trailer.mp4', title: 'Тест видео · Big Buck Bunny'});
        });

        this.create = function () {
            this.activity.loader(false);
            if (showSources && !panel) pickSource(false);
            this.activity.toggle();
            if (object.cx_mode === 'native') nativeMode();
            else if (object.cx_mode !== 'sources') website();
            return this.render();
        };
        this.start = function () {
            L.Controller.add('content', {
                toggle: function () { if (panel) panelFocus(side, pos[side]); else toolbarFocus(); },
                left: function () { if (panel) panelFocus(0, pos[0]); else moveButton(-1); },
                right: function () { if (panel) panelFocus(1, pos[1]); else moveButton(1); },
                up: function () { if (panel) panelFocus(side, pos[side] - 1); else toolbarFocus(); },
                down: function () { if (panel) panelFocus(side, pos[side] + 1); else if (frame) frame[0].focus(); },
                back: function () { L.Activity.backward(); }
            });
            if (resumePage) {
                var target = resumePage, choice = resumeChoice;
                resumePage = ''; resumeChoice = ''; embed(target, choice);
            } else if (showSources && !panel) pickSource(false);
            restore('content');
            if (panel) panelFocus(side, pos[side]);
        };
        this.render = function () { return html; };
        this.pause = this.stop = function () {
            if (frame) { resumePage = frame.attr('src'); resumeChoice = frame.data('cx-choice'); }
            stopRequests(); removeFrame();
        };
        this.destroy = function () { logLines.length = 0; debugBox.text(''); alive = false; stopRequests(); removeFrame(); html.remove(); };
    }

    function attach(event) {
        if (!event || event.type !== 'complite') return;
        var card = event.data && event.data.movie;
        var container = event.object && event.object.activity && event.object.activity.render();
        if (!container && event.body) container = event.body;
        if (card && event.data.episodes) card = Object.assign({}, card, {cx_episodes:event.data.episodes});
        if (!card || !container || !container.find || container.find('.cx-launch').length) return;
        var launch = $('<div class="full-start__button selector cx-launch" data-subtitle="Кинопоиск CX · 0.1.15"><svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg><span>CX · Смотреть</span></div>');
        launch.on('hover:enter', function () {
            L.Activity.push({component: COMPONENT, title: titleOf(card) + ' · CX', cx_card: card,
                cx_id: knownId(card), cx_mode: 'sources', url: ''});
        });
        var browser = $('<div class="full-start__button selector cx-browser"><span>Открыть CX в браузере</span></div>');
        browser.on('hover:enter', function () {
            function open(id) {
                var url = pageUrl(id, isSeries(card));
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
        if (anchor.length) anchor.after(browser, launch);
        else container.find('.full-start__buttons').first().append(browser, launch);
    }

    var initialized = false;
    function init() {
        if (initialized) return;
        initialized = true;
        var css = '.cx-screen{position:fixed;top:0;right:0;bottom:0;left:0;z-index:30;background:#090b10;color:#fff;display:flex;flex-direction:column;padding:1em}' +
            '.cx-toolbar{display:flex;flex-wrap:wrap;gap:.5em;flex-shrink:0}.cx-button{padding:.7em 1em;background:#252936;border-radius:.4em;font-size:.85em}' +
            '.cx-button.focus{background:#fff;color:#111}.cx-status{padding:.75em 0;font-size:.8em;min-height:2.5em;flex-shrink:0}' +
            '.cx-picker{display:flex;height:100%}.cx-list{overflow:auto;padding:.5em 1em;width:36%}.cx-list+ .cx-list{width:64%;border-left:1px solid #495064}.cx-list h2{font-size:1.25em;margin:0 0 .8em}.cx-row{padding:.8em 1em;margin:0 0 .45em;border-radius:.45em;background:#242937}.cx-row.cx-current{box-shadow:inset .22em 0 #81c4ff}.cx-chosen:after{content:" ✓"}.cx-row.focus{background:white;color:#121621}' +
            '.cx-debug{box-sizing:border-box;flex:none;height:6em;margin:.35em 0 0;padding:.45em .65em;overflow:auto;background:#111721;border-top:1px solid #526078;color:#e1ebfa;font: .76em/1.25 monospace;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-all}' +
            '.cx-stage{position:relative;flex:1;min-height:0}.cx-frame{width:100%;height:100%;border:0;background:#000}';
        $('<style></style>').text(css).appendTo('head');
        L.Component.add(COMPONENT, Component);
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
