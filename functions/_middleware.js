export async function onRequest(context) {
  const url = new URL(context.request.url);
  if (url.hostname === "narisurakkha.pages.dev") {
    url.hostname = "narisuraksha.pages.dev";
    return Response.redirect(url.toString(), 301);
  }
  return context.next();
}
