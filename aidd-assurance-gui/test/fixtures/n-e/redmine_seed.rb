lang = ENV['L']
ja = lang == 'ja'
Setting.default_language = lang
Setting.force_default_language_for_loggedin = '1'
Setting.force_default_language_for_anonymous = '1'
Setting.login_required = '0'
Setting.host_name = 'localhost'
mk = ->(l, f, n) { u = User.new(firstname: f, lastname: n, mail: "#{l}@example.com", language: lang); u.login = l; u.password = SecureRandom.hex(12); u.save!; u }
u1 = mk.call('dev01', ja ? '太郎' : 'Taro', ja ? '架空' : 'Kaku')
u2 = mk.call('qa01', ja ? '花子' : 'Hanako', ja ? '見本' : 'Mihon')
p = Project.new(name: ja ? '架空の図書館' : 'Fictional Library', identifier: 'lib', is_public: true)
p.trackers = Tracker.all.to_a; p.enabled_module_names = ['issue_tracking']; p.save!
r = Role.givable.first
[u1, u2].each { |u| Member.create!(project: p, principal: u, roles: [r]) }
v = Version.create!(project: p, name: 'v1.2')
t = Tracker.sorted.to_a; s = IssueStatus.sorted.to_a; pr = IssuePriority.order(:position).to_a
User.current = User.where(admin: true).first
rows = [
 [0, 0, 1, ja ? '貸出の上限を超えて借りられる' : 'Loan limit is not enforced', u1, '2026-12-28'],
 [0, 4, 4, ja ? "検索すると画面が止まる, 再現率100%" : 'Search freezes, 100% reproducible', u1, '2027-01-15'],
 [0, 5, 0, ja ? '見出しの文字が小さい' : 'Heading font too small', nil, nil],
 [0, 2, 3, ja ? '延滞日数が1日ずれる' : 'Overdue days off by one', u2, '2026-12-20'],
 [1, 1, 2, ja ? '予約の順番を利用者に示すこと' : 'Show the reservation order to the user', u2, '2027-01-31'],
 [1, 0, 1, ja ? '返却の通知をメールで送ること' : 'Send a return notice by mail', nil, nil],
 [2, 3, 1, ja ? '検証環境の利用申請' : 'Request access to the staging environment', u1, '2027-01-10'],
]
rows.each { |tr, st, pp, sub, as, due|
  i = Issue.new(project: p, tracker: t[tr], subject: sub, author: u2, priority: pr[pp], assigned_to: as, due_date: due, start_date: '2026-12-01', fixed_version: v, description: (ja ? "1行目\n2行目 \"引用\"" : "line 1\nline 2 \"quoted\""))
  i.save!
  i.reload; i.update_columns(status_id: s[st].id) }
app = ActionDispatch::Integration::Session.new(Rails.application); app.host = 'localhost'
{ 'all' => '/issues.csv?set_filter=1&status_id=*&c[]=all_inline&c[]=description', 'default' => '/issues.csv?set_filter=1' }.each { |k, path|
  app.get(path); puts app.response.status, app.response.headers['Content-Type']
  File.binwrite("../redmine-#{lang}-#{k}.csv", app.response.body) }
puts s.map(&:name).inspect, t.map(&:name).inspect, pr.map(&:name).inspect, Redmine::VERSION.to_s
