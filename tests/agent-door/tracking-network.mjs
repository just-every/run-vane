export default {
 fetch(request,{fixture}) {
  const {origin,pathname}=new URL(request.url)
  if(pathname==='/robots.txt')return new Response('User-agent: *')
  if(pathname==='/sitemap.xml')return new Response(`<urlset><url><loc>${origin}/</loc></url></urlset>`)
  return new Response(`<script defer src="${fixture.app}/vane.js" data-site="${fixture.id}"></script><button id="${fixture.control}">Join</button>`)
 }
}
