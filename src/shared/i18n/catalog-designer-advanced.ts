const pairs:Record<string,readonly [string,string]>={
 "索引或约束仍有未添加的输入。": ["An index or constraint has input that has not been added.","索引或約束仍有尚未新增的輸入。"],
 "清空未添加的输入": ["Clear unadded input","清空尚未新增的輸入"],
 "放弃尚未加入修改计划的字段输入？": ["Discard column input that has not been added to the plan?","放棄尚未加入修改計畫的欄位輸入？"],
 "放弃尚未加入修改计划的输入？": ["Discard input that has not been added to the plan?","放棄尚未加入修改計畫的輸入？"],
 "仍有未加入修改计划的输入。": ["Some input has not been added to the change plan.","仍有尚未加入修改計畫的輸入。"],
 "放弃未加入计划的输入": ["Discard unplanned input","放棄尚未加入計畫的輸入"],
 "关联触发器": ["Dependent triggers","關聯觸發器"],
 "MariaDB 生成字段不能直接设置 NOT NULL，请使用 CHECK 约束": ["MariaDB generated columns cannot declare NOT NULL; use a CHECK constraint.","MariaDB 產生欄位無法直接設定 NOT NULL，請使用 CHECK 約束。"],
 "TABLE_DESIGN: MariaDB 生成字段不能直接设置 NOT NULL，请使用 CHECK 约束": ["TABLE_DESIGN: MariaDB generated columns cannot declare NOT NULL; use a CHECK constraint.","TABLE_DESIGN: MariaDB 產生欄位無法直接設定 NOT NULL，請使用 CHECK 約束。"],
 "高级字段属性": [
  "Advanced column properties",
  "進階欄位屬性"
 ],
 "表达式": [
  "Expression",
  "運算式"
 ],
 "枚举值（每行一个）": [
  "Enum values (one per line)",
  "列舉值（每行一個）"
 ],
 "生成字段": [
  "Generated column",
  "生成欄位"
 ],
 "普通字段": [
  "Ordinary column",
  "一般欄位"
 ],
 "生成表达式": [
  "Generation expression",
  "生成運算式"
 ],
 "自动更新时间": [
  "Update timestamp automatically",
  "自動更新時間"
 ],
 "字段字符集": [
  "Column character set",
  "欄位字元集"
 ],
 "字段排序规则": [
  "Column collation",
  "欄位定序"
 ],
 "压缩编码": [
  "Compression codec",
  "壓縮編碼"
 ],
 "表达式支持字段、标量函数、运算符与 CASE；数据库仍会校验类型和依赖。": [
  "Expressions support columns, scalar functions, operators and CASE. The database validates types and dependencies.",
  "運算式支援欄位、純量函式、運算子及 CASE；資料庫仍會驗證型別及相依性。"
 ],
 "版本字段": [
  "Version column",
  "版本欄位"
 ],
 "删除标记字段": [
  "Deletion marker column",
  "刪除標記欄位"
 ],
 "符号字段": [
  "Sign column",
  "符號欄位"
 ],
 "求和字段": [
  "Summing columns",
  "加總欄位"
 ],
 "分区表达式": [
  "Partition expression",
  "分割區運算式"
 ],
 "主键表达式": [
  "Primary key expression",
  "主鍵運算式"
 ],
 "采样表达式": [
  "Sampling expression",
  "取樣運算式"
 ],
 "排序表达式": [
  "Sorting expression",
  "排序運算式"
 ],
 "TTL 表达式": [
  "TTL expression",
  "TTL 運算式"
 ],
 "TTL 会由服务器异步清理到期数据。修改已有排序键受 MergeTree 原生限制，分区键与引擎不能原地更换。": [
  "TTL asynchronously removes expired data. Existing sorting-key changes follow native MergeTree restrictions; partition keys and engines cannot be replaced in place.",
  "TTL 由伺服器非同步清理到期資料。排序鍵變更受 MergeTree 原生限制，分割區鍵與引擎無法原地更換。"
 ],
 "MergeTree 表设置": [
  "MergeTree table settings",
  "MergeTree 資料表設定"
 ],
 "表达式约束": [
  "Expression constraint",
  "運算式約束"
 ],
 "CHECK 表达式": [
  "CHECK expression",
  "CHECK 運算式"
 ],
 "结构任务": [
  "Schema tasks",
  "結構工作"
 ],
 "修改 ClickHouse 表选项": [
  "Change ClickHouse table options",
  "修改 ClickHouse 資料表選項"
 ],
 "物化字段": [
  "Materialize column",
  "實體化欄位"
 ],
 "物化索引": [
  "Materialize index",
  "實體化索引"
 ],
 "移除表 TTL": [
  "Remove table TTL",
  "移除資料表 TTL"
 ],
 "物化与部分类型修改由服务器执行；任务状态以 system.mutations 为准，断开连接不会自动取消任务。": [
  "Materialization and some type changes run on the server. Check system.mutations for status; disconnecting does not cancel submitted work.",
  "實體化與部分型別變更由伺服器執行；工作狀態以 system.mutations 為準，斷線不會自動取消工作。"
 ],
 "暂无结构任务": [
  "No schema tasks",
  "暫無結構工作"
 ],
 "还原窗口": [
  "Restore window",
  "還原視窗"
 ],
 "最大化设计器": [
  "Maximize designer",
  "最大化設計器"
 ],
 "视图与程序对象…": [
  "Views and program objects…",
  "檢視與程式物件…"
 ],
 "视图与程序对象": [
  "Views and program objects",
  "檢視與程式物件"
 ],
 "设计视图": [
  "Design view",
  "設計檢視"
 ],
 "程序对象已保存": [
  "Program object saved",
  "程式物件已儲存"
 ],
 "OBJECT_DESIGN: 表达式语法无效或包含不支持的函数": [
  "OBJECT_DESIGN: Invalid expression or unsupported function. Use single quotes for text and engine-specific quotes for columns.",
  "OBJECT_DESIGN: 運算式無效或含不支援的函式。文字使用單引號，欄位使用引擎識別符引號。"
 ],
 "OBJECT_DESIGN: ClickHouse 表结构参数无效": [
  "OBJECT_DESIGN: Invalid ClickHouse schema options.",
  "OBJECT_DESIGN: ClickHouse 結構參數無效。"
 ],
 "OBJECT_DESIGN: 压缩编码无效": [
  "OBJECT_DESIGN: Invalid compression codec.",
  "OBJECT_DESIGN: 壓縮編碼無效。"
 ],
 "OBJECT_DESIGN: 引擎参数字段无效": [
  "OBJECT_DESIGN: Invalid engine argument column.",
  "OBJECT_DESIGN: 引擎參數欄位無效。"
 ],
 "OBJECT_DESIGN: 折叠引擎需要 Int8 符号字段和所需版本字段": [
  "OBJECT_DESIGN: Collapsing engines need an Int8 sign column and the required version column.",
  "OBJECT_DESIGN: 折疊引擎需要 Int8 符號欄位及所需的版本欄位。"
 ],
 "OBJECT_DESIGN: MergeTree 设置无效": [
  "OBJECT_DESIGN: Invalid MergeTree setting.",
  "OBJECT_DESIGN: MergeTree 設定無效。"
 ],
 "OBJECT_DESIGN: 物化操作需要单独保存": [
  "OBJECT_DESIGN: Save each materialization separately.",
  "OBJECT_DESIGN: 實體化操作需要個別儲存。"
 ],
 "OBJECT_DESIGN: 服务器版本不支持表达式默认值": [
  "OBJECT_DESIGN: Server version does not support expression defaults.",
  "OBJECT_DESIGN: 伺服器版本不支援運算式預設值。"
 ],
 "OBJECT_DESIGN: 服务器版本不支持生成字段": [
  "OBJECT_DESIGN: Server version does not support generated columns.",
  "OBJECT_DESIGN: 伺服器版本不支援生成欄位。"
 ],
 "TABLE_DESIGN: 枚举值无效": [
  "TABLE_DESIGN: Invalid enum values.",
  "TABLE_DESIGN: 列舉值無效。"
 ],
 "TABLE_DESIGN: 该复合类型不能直接设为 Nullable": [
  "TABLE_DESIGN: This compound type cannot be wrapped directly in Nullable.",
  "TABLE_DESIGN: 此複合型別無法直接設定為 Nullable。"
 ],
 "TABLE_DESIGN: 生成字段不能同时设置主键、自增或默认值": [
  "TABLE_DESIGN: Generated columns cannot also specify a primary key, auto increment or default.",
  "TABLE_DESIGN: 生成欄位不能同時設定主鍵、自動遞增或預設值。"
 ],
 "TABLE_DESIGN: 字符集只适用于文本字段": [
  "TABLE_DESIGN: Character sets apply to text columns.",
  "TABLE_DESIGN: 字元集只適用於文字欄位。"
 ],
 "TABLE_DESIGN: 字符集参数无效": [
  "TABLE_DESIGN: Invalid character set or collation.",
  "TABLE_DESIGN: 字元集或定序無效。"
 ],
 "TABLE_DESIGN: ON UPDATE 只适用于时间字段": [
  "TABLE_DESIGN: ON UPDATE applies to temporal columns.",
  "TABLE_DESIGN: ON UPDATE 只適用於時間欄位。"
 ],
 "TABLE_DESIGN: 此字段不支持压缩编码": [
  "TABLE_DESIGN: This column does not support compression codecs.",
  "TABLE_DESIGN: 此欄位不支援壓縮編碼。"
 ]
}
export const designerAdvancedEnglish=Object.fromEntries(Object.entries(pairs).map(([key,pair])=>[key,pair[0]]))
export const designerAdvancedTraditional=Object.fromEntries(Object.entries(pairs).map(([key,pair])=>[key,pair[1]]))
