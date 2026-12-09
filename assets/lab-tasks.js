/* ===== lab-tasks.js · 操作题清单与自动验证 ===== */
(function () {
  'use strict';
  var L = window.Lab;
  var fsx = L.fs, A = L.accounts;

  /* 验证器：每个返回 true 表示该步骤已完成 */
  var CHECK = {
    /* ---- 卷一第 35 题：用户管理 ---- */
    userCreated: function (sys) { return !!A.findUser(sys, 'usera') || !!A.findUser(sys, 'userb'); },
    userHome: function (sys) {
      var u = A.findUser(sys, 'usera') || A.findUser(sys, 'userb');
      if (!u) return false;
      try { var r = fsx.stat(sys, u.home); return r.node.t === 'd' && r.node.u === u.uid; } catch (e) { return false; }
    },
    userShell: function (sys) {
      var u = A.findUser(sys, 'usera') || A.findUser(sys, 'userb');
      return !!u && /bash|sh$/.test(u.shell);
    },
    userSudo: function (sys) {
      var u = A.findUser(sys, 'usera') || A.findUser(sys, 'userb');
      if (!u) return false;
      var g = A.findGroup(sys, 'sudo');
      return !!g && (g.members.indexOf(u.name) >= 0 || u.gid === g.gid);
    },
    userRenamed: function (sys) { return !!A.findUser(sys, 'userb') && !A.findUser(sys, 'usera'); },

    /* ---- 卷二第 25 题：磁盘分区 ---- */
    sdbPartition: function (sys) {
      var d = sys.disks.sdb;
      return !!d && d.parts.length >= 1;
    },
    sdbFormatted: function (sys) {
      var d = sys.disks.sdb;
      return !!d && d.parts.length >= 1 && !!d.parts[0].fstype && d.parts[0].mkfs;
    },
    sdbMounted: function (sys) {
      for (var i = 0; i < sys.mounts.length; i++) {
        if (sys.mounts[i].src === '/dev/sdb1' && sys.mounts[i].target !== '/') return true;
      }
      return false;
    },
    sdbWritable: function (sys) {
      var m = null;
      for (var i = 0; i < sys.mounts.length; i++) if (sys.mounts[i].src === '/dev/sdb1') m = sys.mounts[i];
      if (!m) return false;
      try {
        var r = fsx.resolve(sys, m.target);
        return fsx.listDir(sys, r.node).length > 0;
      } catch (e) { return false; }
    },
    fstabEntry: function (sys) {
      try {
        var s = fsx.readFile(sys, '/etc/fstab');
        return /\/dev\/sdb1|sdb1/.test(s) && !/^\s*#.*sdb1/m.test(s);
      } catch (e) { return false; }
    },

    /* ---- 卷二第 5/13 题：权限与链接 ---- */
    chmod755: function (sys) {
      try { return (fsx.stat(sys, '/home/ubuntu/work/perm.txt').node.m & 0o777) === 0o755; } catch (e) { return false; }
    },
    symlinkMade: function (sys) {
      try { var r = fsx.lstat(sys, '/home/ubuntu/work/link.txt'); return r.node.t === 'l'; } catch (e) { return false; }
    },
    hardlinkMade: function (sys) {
      try {
        var a = fsx.stat(sys, '/home/ubuntu/work/perm.txt'), b = fsx.stat(sys, '/home/ubuntu/work/hard.txt');
        return a.node.ino === b.node.ino && a.node.nl >= 2;
      } catch (e) { return false; }
    },

    /* ---- 卷三第 24 题：Shell 脚本 + 压缩 ---- */
    scriptCreated: function (sys) {
      try {
        var s = fsx.readFile(sys, 'goodnight');
        return /goodnight/.test(s) && /^#!/.test(s);
      } catch (e) {
        try { var s2 = fsx.readFile(sys, '/home/ubuntu/goodnight'); return /goodnight/.test(s2) && /^#!/.test(s2); } catch (e2) { return false; }
      }
    },
    scriptExecutable: function (sys) {
      var p = null;
      try { p = fsx.stat(sys, 'goodnight').node; } catch (e) { try { p = fsx.stat(sys, '/home/ubuntu/goodnight').node; } catch (e2) { return false; } }
      return !!(p.m & 0o111);
    },
    scriptTarred: function (sys) {
      var cands = ['myshell.tar.gz', '/home/ubuntu/myshell.tar.gz', 'goodnight.tar.gz'];
      for (var i = 0; i < cands.length; i++) {
        try { var s = fsx.readFile(sys, cands[i]); if (s.indexOf('#TAR#') === 0) return true; } catch (e) { }
      }
      return false;
    },

    /* ---- 卷三第 25 题：字符串比较脚本 ---- */
    eqScript: function (sys) {
      var cands = ['eqtest.sh', '/home/ubuntu/eqtest.sh', 'eq.sh', '/home/ubuntu/eq.sh'];
      for (var i = 0; i < cands.length; i++) {
        try {
          var s = fsx.readFile(sys, cands[i]);
          if (/read/.test(s) && /EQ/.test(s) && /UNEQ/.test(s)) return true;
        } catch (e) { }
      }
      return false;
    },
    eqRan: function (sys) { return !!sys.__eqRan; },

    /* ---- 卷三第 23 题：test 运算符 ---- */
    testReadable: function (sys) {
      return !!sys.__testedReadable;
    },

    /* ---- 卷四第 11 题：Makefile ---- */
    makefileCreated: function (sys) {
      var cands = ['Makefile', '/home/ubuntu/Documents/abc/Makefile', '/home/ubuntu/Documents/Makefile', 'makefile'];
      for (var i = 0; i < cands.length; i++) {
        try { var s = fsx.readFile(sys, cands[i]); if (/ABC|\$\(TARGET\)|\$\(CC\)/.test(s) && /a\.o/.test(s) && /\t/.test(s)) return true; } catch (e) { }
      }
      return false;
    },
    makeBuilt: function (sys) {
      var cands = ['ABC', '/home/ubuntu/Documents/abc/ABC', '/home/ubuntu/Documents/ABC'];
      for (var i = 0; i < cands.length; i++) {
        try { var s = fsx.readFile(sys, cands[i]); if (s.indexOf('#ELF#') === 0) return true; } catch (e) { }
      }
      return false;
    },
    gccCompiled: function (sys) {
      var cands = ['test', '/home/ubuntu/Documents/test', 'a.out', '/home/ubuntu/a.out'];
      for (var i = 0; i < cands.length; i++) {
        try { var s = fsx.readFile(sys, cands[i]); if (s.indexOf('#ELF#') === 0) return true; } catch (e) { }
      }
      return false;
    },

    /* ---- 卷四第 22-24 题：Python ---- */
    pyTemp: function (sys) {
      var cands = ['temp.py', '/home/ubuntu/Documents/temp.py', '/home/ubuntu/Documents/abc/temp.py', '/home/ubuntu/temp.py'];
      for (var i = 0; i < cands.length; i++) {
        try { var s = fsx.readFile(sys, cands[i]); if (/1\.8/.test(s) && /32/.test(s) && /input/.test(s)) return true; } catch (e) { }
      }
      return false;
    },
    pyMax: function (sys) {
      var cands = ['max.py', '/home/ubuntu/Documents/max.py', '/home/ubuntu/Documents/abc/max.py', '/home/ubuntu/max.py'];
      for (var i = 0; i < cands.length; i++) {
        try { var s = fsx.readFile(sys, cands[i]); if (/def\s+max\b/.test(s) && /input/.test(s)) return true; } catch (e) { }
      }
      return false;
    },
    pySort: function (sys) {
      var cands = ['sort.py', '/home/ubuntu/Documents/sort.py', '/home/ubuntu/Documents/abc/sort.py', '/home/ubuntu/sort.py'];
      for (var i = 0; i < cands.length; i++) {
        try { var s = fsx.readFile(sys, cands[i]); if (/sort/.test(s) && /Zhang San/.test(s) && /score/.test(s)) return true; } catch (e) { }
      }
      return false;
    }
  };

  var GROUPS = [
    {
      id: 'p1', label: '卷一 · 用户', title: '综合习题（一）· 用户与组管理',
      tasks: [
        { id: 'p1-35a', src: '卷一 35 题', name: '创建用户 usera',
          desc: '用 useradd 创建用户 usera，指定主目录与默认 Shell 为 /bin/bash。',
          cmd: 'sudo useradd -m -s /bin/bash usera', check: 'userCreated' },
        { id: 'p1-35b', src: '卷一 35 题', name: '家目录已创建',
          desc: 'usera 的主目录 /home/usera 存在且属主是 usera。',
          cmd: 'ls -ld /home/usera', check: 'userHome' },
        { id: 'p1-35c', src: '卷一 35 题', name: '赋予 sudo 权限',
          desc: '用 usermod -aG 把 usera 追加到 sudo 组，使其具有管理员权限。',
          cmd: 'sudo usermod -aG sudo usera', check: 'userSudo' },
        { id: 'p1-35d', src: '卷一 35 题', name: '更名为 userb',
          desc: '用 usermod -l 把 usera 改名为 userb。',
          cmd: 'sudo usermod -l userb usera', check: 'userRenamed' },
        { id: 'p1-35e', src: '卷一 35 题', name: '验证结果',
          desc: '用 id 命令确认 userb 的 UID、主组与附加组都正确。',
          cmd: 'id userb', check: 'userRenamed' }
      ]
    },
    {
      id: 'p2', label: '卷二 · 磁盘', title: '综合习题（二）· 磁盘分区与挂载',
      tasks: [
        { id: 'p2-25a', src: '卷二 25 题', name: '给 /dev/sdb 建分区',
          desc: '用 fdisk 在新硬盘 /dev/sdb 上建主分区 1（+500M 并 w 保存）；也可用 echo/printf 管道自动输入。',
          cmd: 'printf "n\\np\\n1\\n\\n+500M\\nw\\n" | sudo fdisk /dev/sdb', check: 'sdbPartition' },
        { id: 'p2-25b', src: '卷二 25 题', name: '格式化为 ext4',
          desc: '用 mkfs 把 /dev/sdb1 格式化成 ext4 文件系统。',
          cmd: 'sudo mkfs -t ext4 /dev/sdb1', check: 'sdbFormatted' },
        { id: 'p2-25c', src: '卷二 25 题', name: '挂载到 /mnt/disk1',
          desc: '用 mount 把 /dev/sdb1 挂载到 /mnt/disk1，然后用 df -h 确认。',
          cmd: 'sudo mount /dev/sdb1 /mnt/disk1', check: 'sdbMounted' },
        { id: 'p2-25d', src: '卷二 25 题', name: '在挂载点写入文件',
          desc: '往 /mnt/disk1 里写一个文件，验证挂载后可读写。',
          cmd: 'sudo sh -c "echo hello > /mnt/disk1/test.txt"', check: 'sdbWritable' },
        { id: 'p2-05a', src: '卷二 5 题', name: 'chmod 设为 755',
          desc: '先在 ~/work 下建 perm.txt，再把权限改成 755。',
          cmd: 'cd ~/work && touch perm.txt && chmod 755 perm.txt', check: 'chmod755' },
        { id: 'p2-13a', src: '卷二 13 题', name: '建立符号链接',
          desc: '给 perm.txt 建一个符号链接 link.txt，用 ls -l 观察箭头指向。',
          cmd: 'cd ~/work && ln -s perm.txt link.txt', check: 'symlinkMade' },
        { id: 'p2-13b', src: '卷二 13 题', name: '建立硬链接',
          desc: '给 perm.txt 建一个硬链接 hard.txt，用 stat -c %h 看链接计数变成 2。',
          cmd: 'cd ~/work && ln perm.txt hard.txt', check: 'hardlinkMade' }
      ]
    },
    {
      id: 'p3', label: '卷三 · Shell', title: '综合习题（三）· Shell 编程',
      tasks: [
        { id: 'p3-24a', src: '卷三 25 题', name: '不用编辑器建脚本',
          desc: '用 echo 重定向创建 goodnight 脚本，内容为输出 goodnight!。',
          cmd: 'echo "#!/bin/bash" > goodnight && echo \'echo "goodnight!"\' >> goodnight', check: 'scriptCreated' },
        { id: 'p3-24b', src: '卷三 25 题', name: '加执行权限并运行',
          desc: 'chmod +x 后用 ./goodnight 执行，应输出 goodnight!。',
          cmd: 'chmod +x goodnight && ./goodnight', check: 'scriptExecutable' },
        { id: 'p3-24c', src: '卷三 25 题', name: '压缩成 tar.gz',
          desc: '用 tar -zcvf 把脚本打包成 myshell.tar.gz，再用 tar -ztvf 查看内容。',
          cmd: 'tar -zcvf myshell.tar.gz goodnight && tar -ztvf myshell.tar.gz', check: 'scriptTarred' },
        { id: 'p3-25a', src: '卷三 26 题', name: '写字符串比较脚本',
          desc: '用 read 读入两个字符串，相等输出 EQ，否则输出 UNEQ。用 heredoc 写文件最省事。',
          cmd: "cat > eqtest.sh <<'EOF'\n#!/bin/bash\nread s1\nread s2\nif [ \"$s1\" = \"$s2\" ]; then echo EQ; else echo UNEQ; fi\nEOF", check: 'eqScript' },
        { id: 'p3-25b', src: '卷三 26 题', name: '运行并验证两种情况',
          desc: '用管道喂两行相同/不同的字符串，确认输出 EQ 与 UNEQ。',
          cmd: 'chmod +x eqtest.sh && echo -e "abc\\nabc" | ./eqtest.sh && echo -e "abc\\nedf" | ./eqtest.sh', check: 'eqRan' },
        { id: 'p3-23a', src: '卷三 23 题', name: '用 test 判断文件可读',
          desc: '先确保 ~/work/perm.txt 存在，再用 [ -r 文件 ] 判断是否可读，配合 && 输出结果。',
          cmd: '[ -r ~/work/perm.txt ] && echo 可读', check: 'testReadable' }
      ]
    },
    {
      id: 'p4', label: '卷四 · 编译', title: '综合习题（四）· GCC / Makefile / Python',
      tasks: [
        { id: 'p4-03a', src: '卷四 3 题', name: 'GCC 编译并运行',
          desc: '把 ~/Documents/test.c 编译成 test 并运行，应输出 Hello, Ubuntu 22.04!。',
          cmd: 'cd ~/Documents && gcc test.c -o test && ./test', check: 'gccCompiled' },
        { id: 'p4-11a', src: '卷四 11 题', name: '按关系图写 Makefile',
          desc: '在 ~/Documents/abc（预置 a.c/a.h/b.c/b.h/c.c）写出符合原卷第 11 题模块关系图的 Makefile，含 clean/install/uninstall。',
          cmd: "cd ~/Documents/abc && cat > Makefile <<'EOF'\nCC = gcc\nCFLAGS = -Wall\nTARGET = ABC\nOBJS = a.o b.o c.o\n\n$(TARGET): $(OBJS)\n\t$(CC) $^ -o $@\n\na.o: a.c a.h\n\t$(CC) $(CFLAGS) -c $< -o $@\n\nb.o: b.c a.h b.h\n\t$(CC) $(CFLAGS) -c $< -o $@\n\nc.o: c.c b.h\n\t$(CC) $(CFLAGS) -c $< -o $@\n\nclean:\n\trm -f $(OBJS) $(TARGET)\n\ninstall: $(TARGET)\n\tcp $(TARGET) /usr/local/bin/\n\nuninstall:\n\trm -f /usr/local/bin/$(TARGET)\n\n.PHONY: clean install uninstall\nEOF", check: 'makefileCreated' },
        { id: 'p4-11b', src: '卷四 11 题', name: 'make 构建并运行',
          desc: '执行 make 生成可执行文件 ABC，运行它应输出 ABC result = 31。',
          cmd: 'cd ~/Documents/abc && make && ./ABC', check: 'makeBuilt' },
        { id: 'p4-22a', src: '卷四 22 题', name: 'Python 温度转换',
          desc: '写 temp.py：读入华氏温度，按 C=(F-32)/1.8 转成摄氏并保留两位小数输出（测试输入 96 → 35.56）。',
          cmd: "cat > ~/Documents/temp.py <<'EOF'\nF = float(input('请输入华氏温度：'))\nC = (F - 32) / 1.8\nprint('摄氏温度(C)为：%.2f' % C)\nEOF\necho 96 | python3 ~/Documents/temp.py", check: 'pyTemp' },
        { id: 'p4-23a', src: '卷四 23 题', name: 'Python 求三个数最大值',
          desc: '写 max.py：按原卷要求定义 max 函数，读入 3 个整数输出最大值（测试 4/8/6 → 8）。',
          cmd: "cat > ~/Documents/max.py <<'EOF'\ndef max(a, b, c):\n    m = a\n    if b > m:\n        m = b\n    if c > m:\n        m = c\n    return m\n\nx = int(input('请输入第1个数：'))\ny = int(input('请输入第2个数：'))\nz = int(input('请输入第3个数：'))\nprint('其中，最大值为：', max(x, y, z))\nEOF\nprintf '4\\n8\\n6\\n' | python3 ~/Documents/max.py", check: 'pyMax' },
        { id: 'p4-24a', src: '卷四 24 题', name: 'Python 按成绩降序排序',
          desc: '写 sort.py：按原卷表格（Zhang San/Li Si/Wang Wu/Liu Liu/Yang Qi）存为字典列表并用 sort 降序输出。',
          cmd: "cat > ~/Documents/sort.py <<'EOF'\nstudents = [\n    {'name': 'Zhang San', 'score': 78},\n    {'name': 'Li Si', 'score': 82},\n    {'name': 'Wang Wu', 'score': 86},\n    {'name': 'Liu Liu', 'score': 65},\n    {'name': 'Yang Qi', 'score': 90},\n]\ndef get_score(stu):\n    return stu['score']\nstudents.sort(key=get_score, reverse=True)\nprint('排名\\t姓名\\t\\t成绩')\nrank = 1\nfor stu in students:\n    print(rank, stu['name'], stu['score'])\n    rank = rank + 1\nEOF\npython3 ~/Documents/sort.py", check: 'pySort' }
      ]
    }
  ];

  window.LAB_TASKS = { groups: GROUPS, checks: CHECK };
})();
