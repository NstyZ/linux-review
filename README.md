# Linux 操作系统 · 期末刷题站

**公网地址：<https://nstyz.github.io/linux-review/>**

**主站「刷N题」：<https://nstyz.github.io/shua-n-ti/>**

**复习精讲（网页阅读版）：<https://nstyz.github.io/linux-review/review.html>**

**Ubuntu 22.04 终端实操：<https://nstyz.github.io/linux-review/lab.html>**

覆盖 Ubuntu 概述、用户与组、文件与目录、磁盘存储、软件包、系统高级管理、Shell 编程、C/C++ 工具、Python 基础九大章节，并收录课件配套的四套期末综合习题原卷。

## 题库规模

共 **407 题**：

- 章节练习题 **288** 道（9 章，全部配解析）
- 期末综合习题原题 **119** 道（四套：35 + 34 + 26 + 24）

题型：单选 248 · 多选 28 · 判断 36 · 填空 53 · 简答 42

## 功能

- **章节练习**：9 章独立进度，作答自动记录
- **真题卷**：四套课程原卷，含标准答案与解析
- **随机练习**：全库随机 20 题
- **模拟考试**：按章比例抽 50 题、限时 60 分钟，客观题自动判分、主观题自评
- 单选 / 多选 / 判断即时判题，答错自动进错题本
- 填空、简答对照参考答案后自评（4 档掌握度）
- 错题本、收藏夹、全文搜索、学习统计（正确率 / 各章掌握度 / 最近 7 天 / 连续天数）
- 深色 / 浅色主题、字号切换、进度导出导入
- 键盘快捷键：`A`~`H` 选项、`←` `→` 切题、`Enter` 提交（填空回车跳下一空）、`B` 收藏、`/` 搜索、`Esc` 关弹窗、`?` 帮助
- 手机 / 平板自适应（侧栏折叠为抽屉）

## 终端实操（lab.html）

浏览器里的 Ubuntu 22.04 终端，模拟了虚拟文件系统、用户/组数据库、进程表、磁盘分区与挂载、软件包、Shell 解释器、GCC/Make/Python：

- **24 个操作题任务**对应四套真题的操作题，做完点「检查」自动验证结果
- 支持管道、重定向、heredoc、变量、算术、流程控制、函数、命令替换、通配符、Tab 补全、历史命令
- 用户管理（useradd/usermod/userdel/groupadd/gpasswd）、sudo/su 提权
- 磁盘管理（fdisk 交互分区、mkfs 格式化、mount/umount 挂载遮蔽、df/lsblk/blkid）
- 软件包（apt/apt-get/dpkg/add-apt-repository，含依赖解析）
- Shell 脚本可执行、tar/gzip/zip 压缩解压
- 编译构建（gcc 四阶段、make 自动变量与增量构建、gdb、python3）

## 复习精讲（review.html）

**不是直接塞一个 PDF**，而是把 122 页 A4 复习资料重排成手机友好的长文阅读页：

- 固定顶栏 + 阅读进度条 + 侧边目录（自动生成，滚动高亮）
- 表格自动加横向滚动容器，窄屏不撑破
- **三种阅读主题**：深色 / 浅色 / 杂志风
- 需要打印或离线保存时，仍可一键下载 PDF

## 深链接

- `/linux-review/#` —— 首页
- `review.html#sec-3` —— 直达第 3 章

## 本地使用

双击 `index.html` 即可，无需服务器、无需联网。进度保存在浏览器 localStorage。

## 目录结构

```
linux-review/
├─ index.html              # 刷题站外壳
├─ review.html             # 复习精讲（网页阅读版）
├─ lab.html                # Ubuntu 22.04 终端实操
├─ assets/
│  ├─ style.css            # 设计系统
│  ├─ data.js              # 题库数据（407 题）
│  └─ app.js               # 应用逻辑
├─ linux-review-notes.pdf  # 122 页复习资料（打印/离线版）
└─ 404.html
```

## 数据说明

题干、答案与解析来自课程课件（12 个 PPT）与四套期末综合习题 PDF。

> 进度只保存在当前浏览器，不会上传。换设备请用「设置 → 导出/导入」。
