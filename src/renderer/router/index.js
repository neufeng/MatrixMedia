import Router from "vue-router";
import Layout from "@/layout";
export const constantRouterMap = [
  {
    path: "/",
    redirect: "/data-stats",
    hidden: true,
  },
  {
    path: "/data-stats",
    component: Layout,
    meta: {
      navModule: "dataStats",
      title: "所有账号",
      sidebarLeaf: true,
      affix: true,
    },
    children: [
      {
        path: "",
        name: "账号数据",
        component: () => import("@/views/dataStats/index"),
        meta: { title: "所有账号" },
      },
    ],
  },
  {
    path: "/project-detail",
    component: Layout,
    redirect: "/project-detail",
    hidden: true,
    children: [
      {
        path: "",
        name: "项目详情",
        component: () => import("@/views/projectDetail/index"),
        meta: { noSlide: true, title: "项目详情" },
      },
    ],
  },
  {
    path: "/video-manager",
    component: Layout,
    redirect: "/video-manager",
    hidden: true,
    children: [
      {
        path: "/video-manager",
        name: "视频管理",
        component: () => import("@/views/videoManager/index"),
        meta: { noSlide: true, title: "视频管理" },
      },
    ],
  },
  {
    path: "/shortDrama",
    component: Layout,
    hidden: true,
    children: [{
      path: "",
      name: "AI 短剧",
      component: () => import("@/views/shortDrama/index"),
      meta: { noSlide: true, title: "AI 短剧" },
    }],
  },
  {
    path: "/dramaCommentary",
    component: Layout,
    hidden: true,
    children: [
      {
        path: "",
        name: "热剧解说",
        component: () => import("@/views/dramaCommentary/index"),
        meta: { noSlide: true, title: "热剧解说" },
      },
    ],
  },
  {
    path: "/overseas",
    component: Layout,
    hidden: true,
    children: [
      {
        path: "",
        name: "海外选片",
        component: () => import("@/views/overseas/index"),
        meta: { noSlide: true, title: "海外选片" },
      },
    ],
  },
  {
    path: "/auto-publish",
    component: Layout,
    redirect: "/auto-publish",
    hidden: true,
    children: [
      {
        path: "",
        name: "AI定时发帖",
        component: () => import("@/views/autoPublish/index"),
        meta: { noSlide: true, title: "AI 定时发帖" },
      },
    ],
  },
  {
    path: "*",
    component: () => import("@/views/404"),
    hidden: true,
  },
];

const createRouter = () =>
  new Router({
    scrollBehavior: () => ({ y: 0 }),
    routes: constantRouterMap,
  });

export function resetRouter() {
  const newRouter = createRouter();
  router.matcher = newRouter.matcher;
}
const router = createRouter();

export default router;
