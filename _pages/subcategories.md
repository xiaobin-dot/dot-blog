---
layout: archive
title: "二級分類"
permalink: /subcategories/
robots: "noindex, nofollow" 
seo:
  noindex: true
---

<h1>📂 二級分類</h1>

{% assign all_posts = site.posts | sort: 'date' | reverse %}
{% assign all_subcategories = "" | split: "" %}

{% for post in all_posts %}
  {% if post.subcategories %}
    {% for subcat in post.subcategories %}
      {% unless all_subcategories contains subcat %}
        {% assign all_subcategories = all_subcategories | push: subcat %}
      {% endunless %}
    {% endfor %}
  {% endif %}
{% endfor %}

<ul>
{% for subcat in all_subcategories %}
  <li>
    <h2>{{ subcat | escape }}</h2>
    <ul>
      {% for post in all_posts %}
        {% if post.subcategories contains subcat %}
          <li><a href="{{ post.url | relative_url }}">{{ post.title | escape }}</a></li>
        {% endif %}
      {% endfor %}
    </ul>
  </li>
{% endfor %}
</ul>
