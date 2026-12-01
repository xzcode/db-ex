const pairs:Record<string,readonly[string,string]>={
 '关闭将放弃未提交的 Key、值或成员修改。':['Closing discards uncommitted key, value or member changes.','關閉將放棄未提交的 Key、值或成員修改。'],
 '切换或刷新将放弃尚未提交的值与成员修改。':['Switching or refreshing discards uncommitted value and member edits.','切換或重新整理將放棄尚未提交的值與成員修改。'],
 '撤销值修改':['Discard value changes','捨棄值修改'],
 '撤销成员修改':['Discard member changes','捨棄成員修改'],
 '值与成员修改需单独保存或撤销，再保存 Key 属性。':['Save or discard value and member edits separately before saving key properties.','值與成員修改需單獨儲存或捨棄，再儲存 Key 屬性。'],
 '字节编码':['Byte encoding','位元組編碼'],
 '切换编码保留原始字节；无法解码为文本时使用 Hex 或 Base64。':['Changing encoding preserves the original bytes. Use Hex or Base64 for non-text data.','切換編碼保留原始位元組；無法解碼為文字時使用 Hex 或 Base64。'],
 '字节范围':['Byte offset','位元組偏移'],
 '总字节数':['Total bytes','總位元組數'],
 '大值按 64 KiB 分页；分页修改保持页长度并保留其他字节与 TTL。':['Large values use 64 KiB pages. Page edits keep the page length and preserve other bytes and TTL.','大值以 64 KiB 分頁；分頁修改維持頁長度並保留其他位元組及 TTL。'],
 '成员匹配（MATCH）':['Member filter (MATCH)','成員比對（MATCH）'],
 '此成员超出单页预览，请按字段筛选后读取。':['This member exceeds the preview budget. Filter the field before reading.','此成員超出單頁預覽，請依欄位篩選後讀取。'],
 '预览不完整':['Incomplete preview','預覽不完整'],
 '本次 SCAN 返回超出预览预算，请缩小 MATCH 后读取。':['This SCAN reply exceeds the preview budget. Narrow MATCH and reload.','本次 SCAN 回傳超出預覽預算，請縮小 MATCH 後讀取。'],
 '插入位置':['Insert position','插入位置'],
 '列表末尾':['End of list','清單結尾'],
 '列表开头':['Start of list','清單開頭'],
 '选中项之前':['Before selection','選取項目之前'],
 '选中项之后':['After selection','選取項目之後'],
 '按索引插入和删除会校验列表长度与原值；重复成员不会误删。':['Indexed insert/delete checks the list length and original value; duplicate members remain distinct.','依索引插入及刪除會檢查清單長度與原值；不會誤刪重複成員。'],
 'REDIS_BYTES: 字节编码无效，请检查 UTF-8、Hex 或 Base64 内容':['REDIS_BYTES: Invalid bytes; check the UTF-8, Hex or Base64 input.','REDIS_BYTES: 位元組編碼無效，請檢查 UTF-8、Hex 或 Base64 內容。'],
 'REDIS_BYTES: 分页编辑必须保持当前页的字节数':['REDIS_BYTES: Page edits must preserve the current page byte count.','REDIS_BYTES: 分頁編輯必須維持目前頁面的位元組數。'],
 'PARTIAL_WRITE: 部分成员可能已写入，请刷新核对':['PARTIAL_WRITE: Some members may have been written. Refresh and inspect the key.','PARTIAL_WRITE: 部分成員可能已寫入，請重新整理核對。']
}
export const redisAdvancedEnglish=Object.fromEntries(Object.entries(pairs).map(([key,v])=>[key,v[0]]))
export const redisAdvancedTraditional=Object.fromEntries(Object.entries(pairs).map(([key,v])=>[key,v[1]]))
