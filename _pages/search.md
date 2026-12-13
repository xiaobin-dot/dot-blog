---
layout: single
title: "搜索本站"
permalink: /search/
---

<h2>🔍 搜索本站内容</h2>

<input type="text" id="search-box" placeholder="输入关键字..." style="width:100%;padding:10px;font-size:16px;margin-bottom:20px;">

<ul id="search-results"></ul>
<p id="search-status"></p>

<script>
  (function () {
    var box = document.getElementById('search-box');
    var results = document.getElementById('search-results');
    var status = document.getElementById('search-status');
    var docs = null;

    function isSafeSiteUrl(url) {
      return typeof url === 'string' && url.charAt(0) === '/' &&
        url.charAt(1) !== '/';
    }

    function render(items, query) {
      results.textContent = '';
      if (!query) { status.textContent = ''; return; }
      if (items.length === 0) {
        status.textContent = '😢 没有找到匹配的结果。';
        return;
      }
      status.textContent = '';
      items.forEach(function (item) {
        if (!isSafeSiteUrl(item.url)) return;
        var li = document.createElement('li');
        var a = document.createElement('a');
        a.href = item.url;
        a.textContent = item.title || item.url;
        li.appendChild(a);
        results.appendChild(li);
      });
    }

    fetch('{{ "/search.json" | relative_url }}')
      .then(function (response) {
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return response.json();
      })
      .then(function (data) {
        docs = Array.isArray(data) ? data : [];
      })
      .catch(function () {
        status.textContent = '搜索索引载入失败，请稍后再试。';
      });

    box.addEventListener('input', function () {
      var query = box.value.trim().toLowerCase();
      if (!query) { render([], ''); return; }
      if (!docs) { status.textContent = '搜索索引载入中…'; return; }
      var terms = query.split(/\s+/).filter(Boolean);
      var hits = docs.filter(function (doc) {
        var haystack = ((doc.title || '') + ' ' + (doc.content || '')).toLowerCase();
        return terms.every(function (term) { return haystack.includes(term); });
      });
      render(hits, query);
    });
  })();
</script>
