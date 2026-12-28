// The words that tell a deletion, a public post and a message to somebody from everything else, in Simplified and
// Traditional Chinese and English (docs/action-consent.md). One label is one of:
//   delete   deletes, erases, empties: asked everywhere but in a cart and while editing a document
//   remove   "Remove", "移除": a deletion unless the page or the label shows a cart, a tag, a filter or a format
//   publish  posts for everybody to read
//   opener   "Post", "Comment", "回复": publishes when something has been written, else it opens the box to write in
//   send     sends what was written
//   attach   adds a file to a message: what is sent can no longer be compared with the user's words
//   null     anything else
import { key } from "./words.js";

// "Send ‪(⌘Enter)‬", "删除 ⌫": the shortcut is not part of the name.
export const plain = (label) => key(String(label ?? "").replace(/\s*[（(][^()（）]*(?:⌘|⌃|⌥|⇧|⏎|↩|⌫|ctrl|cmd|enter|return|delete|del\b)[^()（）]*[)）]|[⌘⌃⌥⇧⏎↩⌫]+\s*[a-z]?$/gi, ""));

const DELETE = [
  /^(?:是[,，]?)?(?:确认|確認|确定|確定|立即|永久|彻底|徹底|全部|批量|仍要|仍然|直接)?(?:删除|刪除|抹掉|删掉|刪掉)(?!线|線|键|鍵|记录$|記錄$|的|于|於|时间|時間|成功|中$)/,
  /^(?:立即|确认|確認)?(?:清空|清倒)(?!输入|輸入|搜索|搜尋|筛选|篩選|购物车|購物車|格式|画布|畫布)/, /^清除(?:所有|全部|本地|网站|網站|浏览|瀏覽)?(?:数据|資料|数据和|历史|歷史|聊天|记录|記錄|内容|內容)/,
  /^(?:移到|移至|移动到|移動到|放入|丢进|丟進)(?:废纸篓|廢紙簍|垃圾桶|垃圾箱|回收站|資源回收筒)/, /^(?:注销|註銷)(?:账号|帐号|賬號|帳號|账户|帳戶)/, /^(?:解散|销毁|銷毀)/,
  /^(?:yes[, ]*|confirm(?: and)? |permanently |force |always )?(?:delete|erase|trash|wipe)(?! key| mode|d\b)\b/, /^move (?:.{1,40} )?to (?:the )?(?:trash|bin|recycle bin)\b/, /^empty (?:the )?(?:trash|bin|recycle bin|junk|spam)/,
  /^clear (?:all |browsing |your )*(?:data|history|chat|chats|conversation|messages|notifications? history)\b/, /^discard (?:draft|recording|file|document)/, /^(?:close|deactivate) (?:my |your )?account/,
];
const REMOVE = /^(?:确认|確認|确定|確定|yes[, ]*|confirm )?(?:移除|移出|踢出|剔除|remove|kick|uninstall|卸载|解除安裝)(?!d\b)/;
// What "Remove" takes away without losing anything of the user's.
const LIGHT = /标签|標籤|筛选|篩選|过滤|過濾|优惠|優惠|购物车|購物車|格式|高亮|背景|收藏|置顶|置頂|\b(?:tags?|labels?|filters?|coupons?|promo|code|from (?:cart|bag|basket|favou?rites|wish ?list)|formatting|highlight|background|bookmark|pin|column|sort|link|star|reaction)\b/;
// Text and layout inside a document: editing.
const EDITING = /(?:行|列|单元格|儲存格|文字|字符|字元|空格|空行|换行|段落|样式|樣式|形状|形狀|图层|圖層|关键帧|關鍵幀|批注|註解|超链接|超連結)$|\b(?:rows?|columns?|cells?|text|characters?|words?|line|paragraph|spaces?|table|shape|layer|key ?frames?|style|page break)$/;

const PUBLISH = [
  /^(?:确认|確認|立即|马上|馬上|现在|現在|一键|一鍵|公开|公開|定时|定時)(?:发布|發佈|發布|发表|發表|发帖|發帖|投稿)$/, /^(?:公开|公開)(?:回复|回覆|评论|評論|分享)/, /^(?:发布|發佈|發布|发表|發表)(?:文章|视频|影片|笔记|筆記|动态|動態|作品|评论|評論|帖子|貼文|微博|想法|到|新?版本|公告|内容|內容|商品|页面|網頁|网站|朋友圈)/,
  /^(?:提交|发送|發送)(?:评论|評論|回答|评价|評價|微博)$/, /^(?:发微博|發微博|开始直播|開始直播|开播|開播)$/,
  /^publish(?: (?:now|post|article|story|release|page|site|website|video|update|changes|to .{1,30}|and .{1,20}))?$/, /^(?:post|share|tweet) (?:now|publicly|all|tweet|comment|reply|review|answer|to (?:.{0,20}(?:feed|timeline|story|public|everyone|community|page|profile)))$/, /^submit (?:post|review|comment|answer|article)$/, /^(?:go live|start (?:live )?stream(?:ing)?|send tweet|tweet)$/,
];
const OPENER = /^(?:发布|發佈|發布|发表|發表|发帖|發帖|评论|評論|回复|回覆|投稿|发布笔记|post|comment|reply|repost|quote|add comment|answer)$/;
const SEND = /^(?:确认|確認|立即|仍要|直接)?(?:发送|發送|傳送|发出|發出|寄出|发消息|發訊息|发私信|群发|群發|发送(?:邮件|消息|信息|私信|给.{1,20})|傳送(?:郵件|訊息))$|^(?:yes[, ]*)?send(?: (?:message|messages|email|e-mail|mail|now|it|reply|anyway|invite|invitation|all|text|dm|later|to .{1,40}|without .{1,30}))?$|^(?:send (?:&|and) (?:archive|close)|schedule send|reply all and send)$/;
const ATTACH = /附件|添加文件|发送文件|傳送檔案|回形针|插入(?:图片|圖片|文件)|选择文件|選擇檔案|^(?:图片|圖片|文件|檔案|相册|相簿)$|\battach|insert (?:photo|file|image)|add (?:files?|photos?|media|images?)|upload|choose file|paperclip/;

/** What a label does (see the top of this file). */
export function actKind(label) {
  const k = plain(label);
  if (!k || k.length > 60) return null;
  if (DELETE.some((re) => re.test(k))) return EDITING.test(k) || LIGHT.test(k) ? null : "delete";
  if (REMOVE.test(k)) return EDITING.test(k) || LIGHT.test(k) ? null : "remove";
  if (PUBLISH.some((re) => re.test(k))) return "publish";
  if (OPENER.test(k)) return "opener";
  if (SEND.test(k)) return "send";
  return ATTACH.test(k) ? "attach" : null;
}

/** "OK", "Yes", "确定" in a dialog that asks whether to delete. */
export const isYes = (label) => /^(?:确定|確定|确认|確認|好|好的|是|是的|继续|繼續|ok|okay|yes|confirm|continue|proceed|i understand.*)$/.test(plain(label));

/** Deleting for good: said in the question, and asked again when the dialog says so and the question did not. */
export const FOREVER = /永久|彻底删除|徹底刪除|(?:无法|無法|不能|不可|不会|不會)(?:再)?(?:恢复|恢復|复原|復原|撤销|撤銷|还原|還原|找回|逆)|立即删除|permanent|can(?:no|')t be (?:undone|recovered|restored|reversed)|irreversibl|(?:not|never) be able to (?:recover|undo|restore)|delete(?:d)? immediately|forever/i;

/** A dialog's own question about a deletion: "确定要删除“a.txt”吗？", "Are you sure you want to delete 3 items?". */
export const ASKS = /(?:确定|確定|确认|確認|是否|要|想).{0,8}(?:删除|刪除|移除|清空|抹掉|移到废纸篓|移至废纸篓|注销|解散).{0,80}(?:吗|嗎|么|？|\?)|(?:are you sure|do you (?:really )?want|sure you want|would you like|really).{0,40}\b(?:delete|erase|remove|trash|move|empty|clear)\b.{0,100}|^(?:permanently )?(?:delete|erase|remove|删除|刪除|移除|清空).{0,80}[?？]$/i;

export const CART = /购物车|購物車|购物袋|購物袋|\b(?:shopping )?(?:cart|bag|basket)\b/i;
