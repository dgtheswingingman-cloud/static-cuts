// The daily post pictures (app/social/slide), also served under /api/ so the
// auto-poster (supabase/functions/social-post) can fetch them: the site's bot
// protection lets /api/ through for machines but challenges /social/.
export { GET } from "../../social/slide/route";
