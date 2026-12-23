import { useState } from "react";
import { Avatar } from "../../ui/Avatar";
import { FileView } from "../../ui/FileView";
import { FloatingButton } from "../../ui/FloatingButton";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { Screen } from "../../ui/Screen";
import { ScreenState } from "../../ui/ScreenState";
import { StatusBox } from "../../ui/StatusBox";
import { TabBar, type TabBarProps } from "../../ui/TabBar";
import { TopBar } from "../../ui/TopBar";
import { VideoPlayer } from "../../ui/VideoPlayer";
import { icons } from "../../ui/icons";
import { avatar } from "../../ui/theme";
import { Frame, NoInsets, Part, State } from "./Show";
import { LONG_NAME, LONG_TITLE, SAVED_AT, aditi, longPerson, nothing } from "./examples";

export function BarsGroup() {
  return (
    <>
      <TopBars />
      <TabBars />
      <Pages />
      <Part name="Loading">
        <State id="loading" label="It says what is loading">
          <Loading label="Loading your tasks" />
        </State>
      </Part>
      <Part name="ScreenState">
        <State id="state-empty" label="Nothing here" on="page">
          <ScreenState
            icon={icons.tasks}
            title="No tasks yet"
            detail="Make the first task for your team."
            action={{ label: "New task", icon: icons.add, onPress: nothing }}
          />
        </State>
        <State id="state-offline" label="No internet, two buttons" on="page">
          <ScreenState
            icon={icons.offline}
            title="KPIs need internet"
            detail="Connect to the internet, then try again."
            action={{ label: "Try again", icon: icons.retry, onPress: nothing }}
            secondAction={{ label: "Open phone settings", onPress: nothing }}
          />
        </State>
        <State id="state-access" label="Not allowed, without a button" on="page">
          <ScreenState icon={icons.lock} title="You cannot open Finance" detail="Ask your admin if you need it." />
        </State>
      </Part>
      <Files />
    </>
  );
}

function TopBars() {
  return (
    <Part name="TopBar">
      <NoInsets>
        <State id="top-bar-main" label="Main page with the company" wide>
          <TopBar
            title="Tasks"
            large
            company={{ name: "Schach Engineers", onPress: nothing }}
            actions={[{ icon: icons.search, label: "Search", onPress: nothing }]}
          />
        </State>
        <State id="top-bar-page" label="Page with a second line and three icons" wide>
          <TopBar
            title="Factory safety refresher"
            subtitle="EXP-0007"
            onBack={nothing}
            actions={[
              { icon: icons.share, label: "Share", onPress: nothing },
              { icon: icons.edit, label: "Edit", onPress: nothing },
              { icon: icons.moreActions, label: "More actions", onPress: nothing },
            ]}
          />
        </State>
        <State id="top-bar-chat" label="Chat" wide>
          <TopBar
            title="Aditi Rao"
            subtitle="Last seen today at 4:02 pm"
            onBack={nothing}
            before={<Avatar person={aditi} size={avatar.bar} on="bar" presence="online" decorative />}
            onTitle={nothing}
            titleLabel="Aditi Rao. Open chat details"
            actions={[
              { icon: icons.call, label: "Voice call", onPress: nothing },
              { icon: icons.cameraOn, label: "Video call", onPress: nothing },
            ]}
          />
        </State>
        <State id="top-bar-long" label="Long title, long name" wide>
          <TopBar title={LONG_TITLE} onBack={nothing} backLabel="Go back without saving" />
          <TopBar
            title={LONG_NAME}
            subtitle="Online"
            onBack={nothing}
            before={<Avatar person={longPerson} size={avatar.bar} on="bar" decorative />}
            onTitle={nothing}
            actions={[{ icon: icons.moreInChat, label: "More actions", onPress: nothing }]}
          />
        </State>
      </NoInsets>
    </Part>
  );
}

function TabBars() {
  const [active, setActive] = useState<TabBarProps["active"]>("home");
  return (
    <Part name="TabBar">
      <NoInsets>
        <State id="tab-bar" label="Nothing new, 8, more than 99" wide>
          <TabBar active={active} onSelect={setActive} />
          <TabBar active="work" inboxCount={8} onSelect={nothing} />
          <TabBar active="inbox" inboxCount={250} onSelect={nothing} />
        </State>
      </NoInsets>
    </Part>
  );
}

function Pages() {
  return (
    <Part name="Screen">
      <State id="screen" label="Top bar, connection, list, floating button, tab bar">
        <Frame height={520}>
          <Screen
            title="Tasks"
            topBar={{ large: true, company: { name: "Schach Engineers", onPress: nothing } }}
            offlineAware={{ state: "off", savedAt: SAVED_AT, onAction: nothing }}
            floating={<FloatingButton main={{ label: "New task", icon: icons.add, onPress: nothing }} />}
            tabBar={<TabBar active="work" inboxCount={8} onSelect={nothing} />}
          >
            <ListRow first lead={<StatusBox of="late" />} title="Reconcile October receivables" second="3 days late" onPress={nothing} />
            <ListRow lead={<StatusBox of="todo" />} title="Factory safety refresher" second="Sun 27 Dec" onPress={nothing} />
          </Screen>
        </Frame>
      </State>
    </Part>
  );
}

function Files() {
  return (
    <>
      <Part name="FileView">
        <State id="file-text" label="Text">
          <Frame height={360}>
            <FileView file={{ name: "notes.txt", mimeType: "text/plain", text: LONG_TITLE }} />
          </Frame>
        </State>
        <State id="file-other" label="The app cannot show it">
          <Frame height={420}>
            <FileView
              file={{ name: "podium-drawings.dwg", mimeType: "application/acad", size: "4.2 MB" }}
              onOpen={nothing}
              onShare={nothing}
            />
          </Frame>
        </State>
        <State id="file-broken" label="A photo that does not load">
          <Frame height={420}>
            <FileView
              file={{ name: "receipt.jpg", mimeType: "image/jpeg", size: "1.2 MB", uri: "file:///not-there.jpg" }}
              onOpen={nothing}
            />
          </Frame>
        </State>
      </Part>
      <Part name="VideoPlayer">
        <State id="video" label="It cannot play. No video belongs to the app, so the picture is checked with a real recording">
          <VideoPlayer uri="file:///not-there.mp4" name="Recording of Podium drawings review" />
        </State>
      </Part>
    </>
  );
}
