---
layout: home
author_profile: true
header:
  overlay_color: "#333"
  overlay_filter: 0.55
  overlay_image: "/assets/images/unsplash-bg.jpg"
title: "歡迎來到我的博客首頁"
excerpt: "記錄思考、創作與探索的足跡。"
entries_layout: list
classes: wide
robots: "noindex, nofollow"
---

<div style="text-align:center; margin-bottom:20px;">
  <h2>👋 歡迎來到我的個人博客</h2>
  <p style="font-size:1.1em; color:#f0f0f0;text-shadow:0 1px 3px rgba(0,0,0,.7);">這裏是我的寫作與思考空間，你可以在下方找到不同主題的內容。</p>
</div>

<!-- ====== 全站統計資訊（精準版） ====== -->
<div id="site-stats" style="text-align:center; margin:60px auto; padding:30px; border-top:1px solid #ddd;">
  <h3>📊 全站統計資訊</h3>

{% assign total_words = 0 %}
{% assign post_count = site.posts | size %}

{% for post in site.posts %}
  {% assign text_to_count = post.content | strip_html | strip_newlines | replace: "&nbsp;", " " %}
  {% assign text_clean = text_to_count 
    | remove: " " | remove: "	"
    | remove: "*" | remove: "-" | remove: "`" | remove: ">" | remove: "#" 
    | remove: "，" | remove: "。" | remove: "：" | remove: "；" | remove: "？" | remove: "！" | remove: "、" | remove: "（" | remove: "）" | remove: "《" | remove: "》"
    | remove: "," | remove: "." | remove: ":" | remove: ";" | remove: "?" | remove: "!" | remove: "&" | remove: "(" | remove: ")" | remove: "—" 
    | remove: "🎉" | remove: "/" %}
  {% assign content_length = text_clean | size %}
  {% assign total_words = total_words | plus: content_length %}
{% endfor %}

{% assign total_categories = site.categories | size %}
{% assign sorted_posts = site.posts | sort: "date" %}
{% assign last_post = sorted_posts | last %}
{% assign last_updated = last_post.last_modified_at | default: last_post.date | date: "%Y-%m-%d" %}
{% assign total_read_time = total_words | divided_by: 350.0 | ceil %}

<p style="margin:5px 0; color:#444;">📝 文章總數：<strong>{{ post_count }}</strong> 篇</p>
<p style="margin:5px 0; color:#444;">✍️ 全站總字數：<strong>{{ total_words | number_with_delimiter }}</strong> 字</p>

{% if post_count > 0 %}
  {% assign avg_words = total_words | divided_by: post_count %}
  <p style="margin:5px 0; color:#444;">📈 平均每篇文章字數：<strong>{{ avg_words | round }}</strong> 字</p>
{% endif %}

<p style="margin:5px 0; color:#444;">⏱️ 全站總閱讀時間：約 <strong>{{ total_read_time }}</strong> 分鐘</p>
<p style="margin:5px 0; color:#444;">📂 分類數：<strong>{{ total_categories }}</strong> 個</p>
<p style="margin:5px 0; color:#444;">🕒 最近更新：<strong>{{ last_updated }}</strong></p>
</div>
<!-- ====== End 全站統計資訊 ====== -->


<div style="display:flex; flex-wrap:wrap; justify-content:center; gap:20px; margin-bottom:50px;">
  <a href="{{ '/about/' | relative_url }}" style="flex:1 1 150px; max-width:200px; text-align:center; padding:15px; background:#444; color:#fff; text-decoration:none; border-radius:8px; transition:0.3s;">關於我</a>
  <a href="{{ '/contact/' | relative_url }}" style="flex:1 1 150px; max-width:200px; text-align:center; padding:15px; background:#444; color:#fff; text-decoration:none; border-radius:8px; transition:0.3s;">聯繫我</a>
  <a href="{{ '/tags/' | relative_url }}" style="flex:1 1 150px; max-width:200px; text-align:center; padding:15px; background:#444; color:#fff; text-decoration:none; border-radius:8px; transition:0.3s;">標籤</a>
  <a href="{{ '/categories/' | relative_url }}" style="flex:1 1 150px; max-width:200px; text-align:center; padding:15px; background:#444; color:#fff; text-decoration:none; border-radius:8px; transition:0.3s;">分類</a>
  <a href="{{ '/subcategories/' | relative_url }}" style="flex:1 1 150px; max-width:200px; text-align:center; padding:15px; background:#444; color:#fff; text-decoration:none; border-radius:8px; transition:0.3s;">二級分類</a>
  <a href="{{ '/archives/' | relative_url }}" style="flex:1 1 150px; max-width:200px; text-align:center; padding:15px; background:#444; color:#fff; text-decoration:none; border-radius:8px; transition:0.3s;">存檔</a>
</div>

<script>
  document.querySelectorAll('a').forEach(a=>{
    a.addEventListener('mouseenter',()=>a.style.background='#666');
    a.addEventListener('mouseleave',()=>a.style.background='#444');
  });
</script>

<!-- 🔹 分類與二級分類展示（前端 JS + 高級動畫 + 可摺疊文章列表） -->
<div id="category-subcategory" style="margin:40px auto;">
  <h3>📂 分類與二級分類（按文章數統計）</h3>
  <div id="cat-subcat-list"></div>
</div>

<style>
  .subcat-list { overflow:hidden; max-height:0; opacity:0; transition:max-height 0.5s cubic-bezier(0.77,0,0.175,1), opacity 0.3s ease-in-out; margin:5px 0 0 20px; }
  .cat-header { cursor:pointer; display:flex; align-items:center; gap:5px; user-select:none; }
  .cat-header span.arrow { transition: transform 0.3s ease-in-out; display:inline-block; }
  .cat-header:hover { opacity:0.8; }
  .subcat-list li { cursor:pointer; transition: background 0.2s; }
  .subcat-list li:hover { background: rgba(0,0,0,0.05); }
  #subcat-posts { margin-top:10px; padding-left:20px; animation: fadeIn 0.4s ease-in-out; }
  .more-toggle { cursor:pointer; color:#06f; text-decoration:underline; font-size:0.9em; margin-top:5px; }
  @keyframes fadeIn { from{opacity:0;transform:translateY(-5px);} to{opacity:1;transform:translateY(0);} }
</style>

<script>
{%- assign posts_data = "" | split: "" -%}
{%- for post in site.posts -%}
  {%- capture post_json -%}{"url":{{ post.url | relative_url | jsonify }},"title":{{ post.title | jsonify }},"categories":{{ post.categories | jsonify }},"subcategories":{% if post.subcategories %}{{ post.subcategories | jsonify }}{% else %}[]{% endif %}}{%- endcapture -%}
  {%- assign posts_data = posts_data | push: post_json -%}
{%- endfor -%}
{%- capture posts_json -%}[{{ posts_data | join: "," }}]{%- endcapture -%}
const posts = {{ posts_json | replace: '<', '\u003c' }};

const catMap={};
posts.forEach(post=>{
  post.categories.slice(0,1).forEach(cat=>{ // 一篇文章只歸一個一級分類
    if(!catMap[cat]) catMap[cat]={};
    post.subcategories.forEach(subcat=>{
      if(!catMap[cat][subcat]) catMap[cat][subcat]=[];
      catMap[cat][subcat].push(post);
    });
  });
});

const container=document.getElementById('cat-subcat-list');
for(const cat in catMap){
  const catDiv=document.createElement('div');
  catDiv.style.marginBottom='15px';

  const catHeader=document.createElement('div');
  catHeader.className='cat-header';

  const arrow=document.createElement('span');
  arrow.className='arrow';
  arrow.textContent='▶';
  catHeader.appendChild(arrow);

  const titleSpan=document.createElement('strong');
  titleSpan.textContent=cat;
  catHeader.appendChild(titleSpan);
  catDiv.appendChild(catHeader);

  const subUl=document.createElement('ul');
  subUl.className='subcat-list';
  subUl.style.listStyle='disc';
  subUl.style.paddingLeft='20px';
  subUl.style.margin='5px 0';

  for(const subcat in catMap[cat]){
    const li=document.createElement('li');
    li.textContent=`${subcat} (${catMap[cat][subcat].length})`;

    li.addEventListener('click',e=>{
      e.stopPropagation();
      const existing=document.getElementById('subcat-posts'); if(existing) existing.remove();
      const postList=document.createElement('ul'); postList.id='subcat-posts';
      const maxShow=5; const postsArr=catMap[cat][subcat];
      postsArr.forEach((p,i)=>{
        const pLi=document.createElement('li'); if(i>=maxShow)pLi.style.display='none';
        const a=document.createElement('a'); a.href=p.url; a.textContent=p.title; a.style.textDecoration='underline'; a.style.color='#06f'; pLi.appendChild(a); postList.appendChild(pLi);
      });
      if(postsArr.length>maxShow){
        const toggle=document.createElement('div'); toggle.className='more-toggle'; toggle.textContent='顯示更多...';
        toggle.addEventListener('click',()=>{ postList.querySelectorAll('li[style*="display: none"]').forEach(li=>li.style.display='list-item'); toggle.remove(); });
        postList.appendChild(toggle);
      }
      catDiv.appendChild(postList);
    });
    subUl.appendChild(li);
  }

  catDiv.appendChild(subUl);

  catHeader.addEventListener('click',()=>{
    const allLists=document.querySelectorAll('.subcat-list');
    const allArrows=document.querySelectorAll('.cat-header .arrow');
    const openPosts=document.getElementById('subcat-posts'); if(openPosts) openPosts.remove();

    allLists.forEach((ul,i)=>{ if(ul!==subUl){ ul.style.maxHeight='0'; ul.style.opacity='0'; allArrows[i].style.transform='rotate(0deg)'; } });

    const isCollapsed=subUl.style.maxHeight==='' || subUl.style.maxHeight==='0px';
    if(isCollapsed){
      subUl.style.maxHeight=subUl.scrollHeight+'px'; subUl.style.opacity='1'; arrow.style.transform='rotate(90deg)';
      arrow.animate([{transform:'rotate(0deg)'},{transform:'rotate(110deg)'},{transform:'rotate(90deg)'}],{duration:300,easing:'ease-out'});
    }else{
      subUl.style.maxHeight='0'; subUl.style.opacity='0'; arrow.style.transform='rotate(0deg)'; 
      const openPosts2=document.getElementById('subcat-posts'); if(openPosts2) openPosts2.remove();
    }
  });

  container.appendChild(catDiv);
}
</script>

<div style="text-align:center; margin:40px auto;">
  <h3>📝 最新發布</h3>
  <p style="color:#555;">以下是我最近的博客文章，更多內容請查看各個分類。</p>
</div>
