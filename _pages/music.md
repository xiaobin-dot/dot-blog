---
layout: analytics
title: 我的靜態音樂站
permalink: /music/
load_player_css: true
---

<div class="center-container">

    <h1>{{ page.title }}</h1>

    {% assign total_tracks = site.data.music | size %}
    <h3>本站共收錄 {{ total_tracks }} 首音樂，歡迎收聽！</h3>
    {% include audio_player.html %}

</div>
