import * as utils from 'utility';
import { Articles } from '../orm.mjs';
import { Op } from 'sequelize';

function getAuthedUserId(ctx) {
    const id = ctx && ctx.state && ctx.state.user && ctx.state.user.id;
    return typeof id === 'number' || typeof id === 'string' ? parseInt(id) : null;
}

function isAdmin(ctx) {
    return (ctx && ctx.state && ctx.state.user && ctx.state.user.role) === 'admin';
}

function requireAdmin(ctx) {
    if (!isAdmin(ctx)) {
        ctx.status = 403;
        ctx.body = { success: false, message: '无权限：仅管理员可操作文章' };
        return false;
    }
    return true;
}

function normalizePrivateFlag(value) {
    return value === true || value === 1 || value === '1' ? 1 : 0;
}

function isArticlePrivate(article) {
    return Number(article?.isPrivate) === 1;
}

function canViewArticle(article, userId) {
    if (!article || Number(article.isDeleted) === 1) return false;
    if (!isArticlePrivate(article)) return true;
    return userId != null && Number(article.userId) === Number(userId);
}

function articleVisibilityWhere(userId) {
    if (userId) {
        return {
            [Op.or]: [
                { isPrivate: 0 },
                { isPrivate: null },
                { userId }
            ]
        };
    }
    return {
        [Op.or]: [
            { isPrivate: 0 },
            { isPrivate: null }
        ]
    };
}

//GET /api/article
async function article(ctx, next) {
    let page = parseInt(ctx.query.page) || 1;
    let size = parseInt(ctx.query.size) || 10;
    let tag = ctx.query.tag || '';
    let search = ctx.query.search ? ctx.query.search : '';
    const userId = getAuthedUserId(ctx);
    const andParts = [articleVisibilityWhere(userId)];
    if (search) {
        andParts.push({
            [Op.or]: [
                { title: { [Op.like]: `%${search}%` } },
                { abbr: { [Op.like]: `%${search}%` } }
            ]
        });
    }
    let {count, rows} = await Articles.findAndCountAll({
        where: {
            isDeleted: 0,
            [Op.and]: andParts,
            ...(tag ? {
                tags: {
                    [Op.substring]: tag
                }
            } : {})
        },
        attributes: ['id', 'userId', 'title', 'abbr', 'tags', 'classify', 'isPrivate', 'createdAt', 'updatedAt'],
        offset: (page - 1) * size,
        limit: size,
        order: [['updatedAt', 'DESC']]
    });

    // 处理每一行的数据
    rows = rows.map(item => {
        const row = item.get({ plain: true });
        // 解析 tags 字符串为数组
        try {
            row.tags = JSON.parse(row.tags || '[]');
        } catch (e) {
            row.tags = [];
        }
        row.createdAt = utils.YYYYMMDDHHmmss(row.createdAt);
        row.updatedAt = utils.YYYYMMDDHHmmss(row.updatedAt);
        return row;
    });

    ctx.body = {
        count: count,
        articles: rows,
        page_all: Math.ceil(count / size),
        page_now: page,
    }
}

//GET /article/id
async function article_detail(ctx, next) {
    let id = parseInt(ctx.params.id);
    const userId = getAuthedUserId(ctx);
    let article = await Articles.findOne({
        where: {
            id: id,
            isDeleted: 0
        }
    });
    if (article && canViewArticle(article, userId)) {
        const articleData = article.get({ plain: true });
        // 解析 tags 字符串为数组
        try {
            articleData.tags = JSON.parse(articleData.tags || '[]');
        } catch (e) {
            articleData.tags = [];
        }
        articleData.updatedAt = utils.YYYYMMDDHHmmss(articleData.updatedAt);
        
        ctx.body = {
            article: articleData
        }
    } else {
        ctx.status = 404;
        ctx.body = {
            message: '文章不存在'
        }
    }
}

//POST /api/article/edit
async function article_update(ctx, next) {
    const userId = getAuthedUserId(ctx);
    if (!userId) {
        ctx.status = 401;
        ctx.body = { success: false, message: '未授权，请登录' };
        return;
    }
    if (!requireAdmin(ctx)) return;
    const id = parseInt(ctx.request.body.id);
    const updateData = ctx.request.body;
    
    try {
        // 查找文章
        const article = await Articles.findOne({ where: { id } });
        if (!article) {
            ctx.status = 404;
            ctx.body = {
                success: false,
                message: '文章不存在'
            };
            return;
        }

        // 处理 tags 数组
        const tags = Array.isArray(updateData.tags) 
            ? JSON.stringify(updateData.tags)  // 如果是数组，转换为 JSON 字符串
            : updateData.tags; 

        // 更新文章
        await Articles.update({
            title: updateData.title,
            content: updateData.content,
            abbr: updateData.abbr,
            tags: tags,
            classify: updateData.classify,
            isPrivate: normalizePrivateFlag(updateData.isPrivate),
            updatedAt: new Date()
        }, {
            where: {
                id: id
            }
        });

        ctx.body = {
            success: true,
            message: '文章更新成功'
        };
    } catch (error) {
        console.error('Update article error:', error);
        ctx.status = 500;
        ctx.body = {
            success: false,
            message: '文章更新失败'
        };
    }
}

async function article_delete(ctx, next) {
    const userId = getAuthedUserId(ctx);
    if (!userId) {
        ctx.status = 401;
        ctx.body = { success: false, message: '未授权，请登录' };
        return;
    }
    if (!requireAdmin(ctx)) return;
    const id = parseInt(ctx.request.body.id);
    const updateData = {
        isDeleted: 1
    };
    
    try {
        // 查找文章
        const article = await Articles.findOne({ where: { id } });
        if (!article) {
            ctx.status = 404;
            ctx.body = {
                success: false,
                message: '文章不存在'
            };
            return;
        }

        // 更新文章
        await Articles.update(updateData, {
            where: {
                id: id
            }
        });

        ctx.body = {
            success: true,
            message: '文章删除成功'
        };
    } catch (error) {
        console.error('Update article error:', error);
        ctx.status = 500;
        ctx.body = {
            success: false,
            message: '文章删除失败'
        };
    }
}

//POST /api/articleAdd
async function article_add(ctx, next) {
    const userId = getAuthedUserId(ctx);
    if (!userId) {
        ctx.status = 401;
        ctx.body = { success: false, message: '未授权，请登录' };
        return;
    }
    if (!requireAdmin(ctx)) return;
    const articleData = ctx.request.body;
    
    try {
        // 处理 tags 数组
        const tags = Array.isArray(articleData.tags) 
            ? JSON.stringify(articleData.tags)
            : articleData.tags;

        // 创建新文章
        const article = await Articles.create({
            userId,
            title: articleData.title,
            content: articleData.content,
            abbr: articleData.abbr,
            tags: tags,
            classify: articleData.classify,
            isPrivate: normalizePrivateFlag(articleData.isPrivate),
            createdAt: new Date(),
            updatedAt: new Date()
        });

        ctx.body = {
            success: true,
            message: '文章发布成功',
            data: {
                id: article.id
            }
        };
    } catch (error) {
        console.error('Add article error:', error);
        ctx.status = 500;
        ctx.body = {
            success: false,
            message: '文章发布失败'
        };
    }
}

export default {
    'GET /api/article': article,
    'GET /api/article/:id': article_detail,
    'POST /api/article/edit': article_update,
    'POST /api/articleAdd': article_add,
    'POST /api/article/delete': article_delete
}

export { canViewArticle, articleVisibilityWhere }