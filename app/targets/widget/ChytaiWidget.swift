// «Читаю зараз» on the Home Screen and the Lock Screen (Max 2026-12-15, variant Б of canvas 1V4Vpo5z6panz1YYtiRoNZ).
//
// The reader page tells the shell which book is being read, where, and a small cover (home.js `widgetSync`); the
// shell (App.js `saveWidget`) keeps them in the App Group's UserDefaults: "now" = JSON {path, title, author, pct,
// page, pages, chapter, paper}, "cover" = a JPEG in base64. Nothing here goes to the network. A tap opens the book in
// the app at its place (chytai://open?book=<path>, App.js `openFromUrl`).

import SwiftUI
import UIKit
import WidgetKit

private let appGroup = "group.com.maxua.chytai"

struct NowBook: Decodable {
  let path: String
  let title: String
  var author: String? = nil
  var pct: Int? = nil
  var page: Int? = nil
  var pages: Int? = nil
  var chapter: String? = nil
  var paper: Bool? = nil
}

struct NowEntry: TimelineEntry {
  let date: Date
  let book: NowBook?
  let cover: UIImage?
}

private func readEntry() -> NowEntry {
  let store = UserDefaults(suiteName: appGroup)
  var book: NowBook?
  if let s = store?.string(forKey: "now"), let data = s.data(using: .utf8) {
    book = try? JSONDecoder().decode(NowBook.self, from: data)
  }
  var cover: UIImage?
  if book != nil, let s = store?.string(forKey: "cover"), !s.isEmpty, let data = Data(base64Encoded: s) {
    cover = UIImage(data: data)
  }
  return NowEntry(date: Date(), book: book, cover: cover)
}

private let sample = NowEntry(
  date: Date(),
  book: NowBook(path: "", title: "Чорна рада", author: "Пантелеймон Куліш", pct: 34, page: 112, pages: 340),
  cover: nil
)

struct Provider: TimelineProvider {
  func placeholder(in context: Context) -> NowEntry { sample }
  func getSnapshot(in context: Context, completion: @escaping (NowEntry) -> Void) {
    let e = readEntry()
    completion(e.book == nil && context.isPreview ? sample : e)
  }
  // The app asks for a new timeline whenever the book or its place changes (ExtensionStorage.reloadWidget).
  func getTimeline(in context: Context, completion: @escaping (Timeline<NowEntry>) -> Void) {
    completion(Timeline(entries: [readEntry()], policy: .never))
  }
}

// The reader's own colours (docs/reader-design.md, --r-*), light and dark.
private func tone(_ light: UInt32, _ dark: UInt32) -> Color {
  Color(UIColor { $0.userInterfaceStyle == .dark ? rgb(dark) : rgb(light) })
}
private func rgb(_ v: UInt32) -> UIColor {
  UIColor(red: CGFloat((v >> 16) & 0xff) / 255, green: CGFloat((v >> 8) & 0xff) / 255, blue: CGFloat(v & 0xff) / 255, alpha: 1)
}
private let paperBg = tone(0xf7f4ee, 0x1a1916)
private let ink = tone(0x1b1a17, 0xece6da)
private let ink2 = tone(0x6b675f, 0xa39d91)
private let ochre = tone(0x9a6418, 0xd9a35a)
private let barFill = tone(0xb5803a, 0xc98f3f)
private let track = tone(0xe4dfd5, 0x36332d)

private extension NowBook {
  var isPaper: Bool { paper == true }
  var percent: Int { max(0, min(100, pct ?? 0)) }
  // «стор. 112 з 340», a paper book's «стор. 112», else the percentage.
  var place: String {
    if isPaper { return page.map { "стор. \($0)" } ?? "Паперова" }
    if let p = page, let n = pages, n > 0 { return "стор. \(p) з \(n)" }
    return "\(percent)%"
  }
  // Every byte but ASCII letters and digits percent-encoded: a file name may hold &, + or Cyrillic.
  var openURL: URL? {
    let plain = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._~")
    return URL(string: "chytai://open?book=" + (path.addingPercentEncoding(withAllowedCharacters: plain) ?? ""))
  }
}

// The site's typographic stand-in when a book has no cover: its title on a colour from the title.
private struct TitleTile: View {
  let book: NowBook
  var big = false
  var body: some View {
    let h = book.title.unicodeScalars.reduce(UInt32(0)) { ($0 &* 31 &+ $1.value) } % 360
    ZStack(alignment: .topLeading) {
      Color(hue: Double(h) / 360, saturation: 0.35, brightness: 0.36)
      VStack(alignment: .leading, spacing: 4) {
        Text(book.title).font(.system(size: big ? 20 : 13, weight: .semibold, design: .serif)).lineLimit(big ? 3 : 4)
        if big, let a = book.author, !a.isEmpty { Text(a).font(.system(size: 12)).opacity(0.8).lineLimit(1) }
      }
      .foregroundStyle(Color(red: 0.94, green: 0.91, blue: 0.83))
      .padding(big ? 16 : 8)
    }
  }
}

private struct Bar: View {
  let pct: Int
  let fill: Color
  let back: Color
  var body: some View {
    GeometryReader { g in
      ZStack(alignment: .leading) {
        Capsule().fill(back)
        Capsule().fill(fill).frame(width: max(4, g.size.width * CGFloat(pct) / 100)).widgetAccentable()
      }
    }
    .frame(height: 4)
  }
}

private struct Empty: View {
  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text("ЧИТАЮ ЗАРАЗ").font(.system(size: 11, weight: .medium)).tracking(1.3).foregroundStyle(ochre)
      Spacer(minLength: 0)
      Text("Відкрийте книжку в Chytai.").font(.system(size: 15, design: .serif)).foregroundStyle(ink)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
  }
}

// Small: the cover itself, with the place and a bar over its foot.
private struct SmallView: View {
  let entry: NowEntry
  var body: some View {
    if let b = entry.book {
      VStack(alignment: .leading, spacing: 6) {
        Spacer(minLength: 0)
        HStack(alignment: .firstTextBaseline) {
          Text(b.isPaper ? b.place : (b.page.map { "стор. \($0)" } ?? ""))
          Spacer(minLength: 4)
          if !b.isPaper { Text("\(b.percent)%").fontWeight(.semibold) }
        }
        .font(.system(size: 13))
        if !b.isPaper { Bar(pct: b.percent, fill: Color(red: 0.89, green: 0.70, blue: 0.42), back: .white.opacity(0.3)) }
      }
      .foregroundStyle(.white)
      .containerBackground(for: .widget) {
        ZStack(alignment: .bottom) {
          if let c = entry.cover {
            Image(uiImage: c).resizable().scaledToFill()
          } else {
            TitleTile(book: b, big: true)
          }
          LinearGradient(colors: [.clear, .black.opacity(0.7)], startPoint: .top, endPoint: .bottom).frame(height: 70)
        }
      }
      .widgetURL(b.openURL)
    } else {
      Empty().containerBackground(paperBg, for: .widget)
    }
  }
}

// Medium: the cover, title, author, the bar, the place and «Продовжити».
private struct MediumView: View {
  let entry: NowEntry
  var body: some View {
    if let b = entry.book {
      HStack(alignment: .top, spacing: 14) {
        Group {
          if let c = entry.cover { Image(uiImage: c).resizable().scaledToFill() } else { TitleTile(book: b) }
        }
        .frame(width: 84, height: 126)
        .clipShape(RoundedRectangle(cornerRadius: 4))
        VStack(alignment: .leading, spacing: 3) {
          Text(b.title).font(.system(size: 17, weight: .medium, design: .serif)).foregroundStyle(ink).lineLimit(2)
          if let a = b.author, !a.isEmpty {
            Text(a).font(.system(size: 13)).foregroundStyle(ink2).lineLimit(1)
          }
          if !b.isPaper { Bar(pct: b.percent, fill: barFill, back: track).padding(.top, 5) }
          Text(b.isPaper || b.page == nil ? b.place : "\(b.place) · \(b.percent)%")
            .font(.system(size: 13)).foregroundStyle(ink2).lineLimit(1).padding(.top, b.isPaper ? 4 : 1)
          Spacer(minLength: 4)
          Text("Продовжити")
            .font(.system(size: 14, weight: .semibold)).foregroundStyle(.white)
            .padding(.horizontal, 16).frame(height: 32)
            .background(Capsule().fill(ochre))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
      }
      .containerBackground(paperBg, for: .widget)
      .widgetURL(b.openURL)
    } else {
      Empty().containerBackground(paperBg, for: .widget)
    }
  }
}

// Lock Screen: a ring with the percentage, a line with the title and the place, and the line over the clock.
private struct CircleView: View {
  let entry: NowEntry
  var body: some View {
    Group {
      if let b = entry.book, !b.isPaper {
        Gauge(value: Double(b.percent), in: 0...100) { Image(systemName: "book") } currentValueLabel: { Text("\(b.percent)%") }
          .gaugeStyle(.accessoryCircularCapacity)
      } else if let b = entry.book {
        ZStack { AccessoryWidgetBackground(); VStack(spacing: 0) { Image(systemName: "book"); Text(b.page.map { "\($0)" } ?? "") .font(.system(size: 12, weight: .semibold)) } }
      } else {
        ZStack { AccessoryWidgetBackground(); Image(systemName: "book") }
      }
    }
    .containerBackground(.clear, for: .widget)
    .widgetURL(entry.book?.openURL)
  }
}

private struct RectView: View {
  let entry: NowEntry
  var body: some View {
    VStack(alignment: .leading, spacing: 1) {
      if let b = entry.book {
        Text(b.title).font(.headline).lineLimit(1)
        Text(b.place).font(.system(size: 14)).lineLimit(1)
        if !b.isPaper { Bar(pct: b.percent, fill: .primary, back: .primary.opacity(0.25)).padding(.top, 3) }
      } else {
        Text("Читаю зараз").font(.headline)
        Text("Відкрийте книжку в Chytai.").font(.system(size: 14)).lineLimit(2)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .containerBackground(.clear, for: .widget)
    .widgetURL(entry.book?.openURL)
  }
}

private struct InlineView: View {
  let entry: NowEntry
  var body: some View {
    if let b = entry.book {
      Label("\(b.title) · \(b.place)", systemImage: "book").widgetURL(b.openURL)
    } else {
      Label("Читаю зараз", systemImage: "book")
    }
  }
}

struct NowView: View {
  @Environment(\.widgetFamily) private var family
  let entry: NowEntry
  var body: some View {
    switch family {
    case .systemMedium: MediumView(entry: entry)
    case .accessoryCircular: CircleView(entry: entry)
    case .accessoryRectangular: RectView(entry: entry)
    case .accessoryInline: InlineView(entry: entry)
    default: SmallView(entry: entry)
    }
  }
}

struct NowReadingWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "now", provider: Provider()) { entry in NowView(entry: entry) }
      .configurationDisplayName("Читаю зараз")
      .description("Книжка, яку ви читаєте, і де ви зупинилися.")
      .supportedFamilies([.systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular, .accessoryInline])
  }
}

@main
struct ChytaiWidgets: WidgetBundle {
  var body: some Widget { NowReadingWidget() }
}
